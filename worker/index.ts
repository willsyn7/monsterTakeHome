import { payload, submitBatch, validate, type SubmissionResult } from '../shared/flights';
import { hasActiveInvite, redeemInvite } from './invites';

interface Env {
  // Cloudflare supplies Google credentials through the federated Firestore binding.
  FIRESTORE: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
  FIREBASE_PROJECT_ID: string;
  ALLOWED_ORIGIN: string;
  STUB_FLIGHT_API?: string;
  FLIGHT_API_URL?: string;
  FLIGHT_API_TOKEN?: string;
  CANDIDATE_NAME?: string;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const jwksUrl =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const encoder = new TextEncoder();
const firestoreDatabaseName = (projectId: string) => `projects/${projectId}/databases/(default)`;
const firestoreDatabaseRoot = (projectId: string) =>
  `https://firestore.googleapis.com/v1/${firestoreDatabaseName(projectId)}`;
const firestoreRoot = (projectId: string) =>
  `${firestoreDatabaseRoot(projectId)}/documents`;

function firestoreFields(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, firestoreValue(item)]),
  );
}

function firestoreValue(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (value && typeof value === 'object' && !Array.isArray(value))
    return { mapValue: { fields: firestoreFields(value as Record<string, unknown>) } };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(firestoreValue) } };
  return { nullValue: null };
}

function readFirestoreFields(fields: Record<string, any> = {}): Record<string, any> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => {
      return [key, readFirestoreValue(value)];
    }),
  );
}

function readFirestoreValue(value: Record<string, any>): any {
  const kind = Object.keys(value || {}).find((name) => name.endsWith('Value'));
  const raw = kind ? value[kind] : null;
  if (kind === 'integerValue') return Number(raw);
  if (kind === 'mapValue') return readFirestoreFields(raw?.fields);
  if (kind === 'arrayValue') return (raw?.values || []).map(readFirestoreValue);
  return raw;
}

async function firestoreFetch(
  env: Env,
  projectId: string,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return env.FIRESTORE.fetch(`${firestoreRoot(projectId)}/${path}`, init);
}

async function createSubmission(
  env: Env,
  projectId: string,
  id: string,
  value: Record<string, unknown>,
): Promise<boolean> {
  const response = await env.FIRESTORE.fetch(
    `${firestoreDatabaseRoot(projectId)}/documents:commit`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: `${firestoreDatabaseName(projectId)}/documents/flightSubmissions/${id}`,
              fields: firestoreFields(value),
            },
            currentDocument: { exists: false },
          },
        ],
      }),
    },
  );
  return response.ok;
}

async function getSubmission(
  env: Env,
  projectId: string,
  id: string,
): Promise<Record<string, any> | null> {
  const response = await firestoreFetch(env, projectId, `flightSubmissions/${id}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Firestore read failed');
  const document = (await response.json()) as { fields?: Record<string, any> };
  return readFirestoreFields(document.fields);
}

async function updateSubmission(
  env: Env,
  projectId: string,
  id: string,
  updates: Record<string, unknown>,
): Promise<void> {
  const response = await env.FIRESTORE.fetch(
    `${firestoreDatabaseRoot(projectId)}/documents:commit`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: `${firestoreDatabaseName(projectId)}/documents/flightSubmissions/${id}`,
              fields: firestoreFields(updates),
            },
            updateMask: { fieldPaths: Object.keys(updates) },
            currentDocument: { exists: true },
          },
        ],
      }),
    },
  );
  if (!response.ok) throw new Error('Firestore write failed');
}

function json(body: unknown, status = 200, origin = ''): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
      Expires: '0',
      ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    },
  });
}

async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

// Firebase issues the ID token after sign-in. Verify its signature and project claims here.
async function verifyFirebaseToken(token: string, projectId: string): Promise<string> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid token');
  const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
  const now = Math.floor(Date.now() / 1000);
  if (
    header.alg !== 'RS256' ||
    typeof header.kid !== 'string' ||
    claims.aud !== projectId ||
    claims.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof claims.sub !== 'string' ||
    !claims.sub ||
    claims.sub.length > 128 ||
    typeof claims.exp !== 'number' ||
    claims.exp <= now ||
    typeof claims.iat !== 'number' ||
    claims.iat > now + 60
  )
    throw new Error('Invalid token');
  const response = await fetch(jwksUrl, { cf: { cacheTtl: 3600, cacheEverything: true } } as any);
  if (!response.ok) throw new Error('Token keys unavailable');
  const jwks = (await response.json()) as { keys: Array<JsonWebKey & { kid?: string }> };
  const key = jwks.keys.find(
    (candidate) => candidate.kid === header.kid && candidate.kty === 'RSA',
  );
  if (!key) throw new Error('Unknown token key');
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    key,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    decodeBase64Url(parts[2]),
    encoder.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw new Error('Invalid token');
  return claims.sub;
}

async function submitFlight(
  env: Env,
  uid: string,
  key: string,
  flight: unknown,
): Promise<SubmissionResult> {
  if (!uuidPattern.test(key))
    return {
      status: 400,
      body: { state: 'failed', error: 'A valid UUID idempotency key is required.' },
    };
  const errors = validate(flight);
  if (Object.keys(errors).length)
    return {
      status: 400,
      body: { state: 'failed', error: 'Please correct the highlighted fields.', fields: errors },
    };
  const stub = env.STUB_FLIGHT_API === 'true';
  if (!stub && (!env.FLIGHT_API_TOKEN || !env.CANDIDATE_NAME))
    return {
      status: 503,
      body: { state: 'failed', error: 'Flight submission service is not configured.' },
    };
  const data = payload(flight);
  const fingerprint = await sha256(JSON.stringify(data));
  const id = await sha256(`${uid}:${key}`);
  const now = Date.now();
  const record: Record<string, any> = {
    uid,
    idempotencyKey: key,
    fingerprint,
    state: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  let createdSubmission = false;
  try {
    // Firestore creates the record only once per user and idempotency key.
    createdSubmission = await createSubmission(env, env.FIREBASE_PROJECT_ID, id, {
      ...record,
      flight: data,
    });
    const stored = createdSubmission
      ? record
      : await getSubmission(env, env.FIREBASE_PROJECT_ID, id);
    if (!stored)
      return { status: 500, body: { state: 'failed', error: 'Could not record submission.' } };
    if (stored.fingerprint !== fingerprint)
      return {
        status: 409,
        body: { state: 'failed', error: 'This key was already used for different details.' },
      };
    if (!createdSubmission) {
      if (stored.state === 'success') return { status: 200, body: { state: 'success' } };
      if (stored.state === 'failed')
        return { status: 502, body: { state: 'failed', error: stored.error } };
      if (stored.state === 'uncertain' || now - stored.updatedAt > 120_000)
        return {
          status: 504,
          body: { state: 'uncertain', message: 'We couldn’t confirm receipt.' },
        };
      return { status: 202, body: { state: 'pending' } };
    }
    if (!stub) {
      const response = await fetch(
        env.FLIGHT_API_URL || 'https://us-central1-crm-sdk.cloudfunctions.net/flightInfoChallenge',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            token: env.FLIGHT_API_TOKEN!,
            candidate: env.CANDIDATE_NAME!,
          },
          body: JSON.stringify(data),
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (!response.ok) {
        await updateSubmission(env, env.FIREBASE_PROJECT_ID, id, {
          state: 'failed',
          error: 'Upstream rejected the flight submission.',
          updatedAt: Date.now(),
        });
        return {
          status: 502,
          body: { state: 'failed', error: 'Upstream rejected the flight submission.' },
        };
      }
    }
    await updateSubmission(env, env.FIREBASE_PROJECT_ID, id, {
      state: 'success',
      updatedAt: Date.now(),
    });
    return { status: 200, body: { state: 'success' } };
  } catch {
    if (createdSubmission)
      await updateSubmission(env, env.FIREBASE_PROJECT_ID, id, {
        state: 'uncertain',
        updatedAt: Date.now(),
      }).catch(() => undefined);
    return { status: 504, body: { state: 'uncertain', message: 'We couldn’t confirm receipt.' } };
  }
}

class RequestBodyTooLarge extends Error {}

async function readJsonBody(request: Request): Promise<unknown> {
  const maxBodyBytes = 32 * 1024;
  if (Number(request.headers.get('Content-Length')) > maxBodyBytes) {
    throw new RequestBodyTooLarge();
  }
  if (!request.body) throw new SyntaxError('Missing request body.');

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = '';
  let bytesRead = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > maxBodyBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestBodyTooLarge();
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

// Cloudflare Worker entry point for CORS, authentication, and flight API routes.
async function handleRequest(request: Request, env: Env): Promise<Response> {
  const origin = request.headers.get('Origin') || '';
  const allowedOrigins = (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (origin && !allowedOrigins.includes(origin))
    return json({ error: 'Origin not allowed.' }, 403);
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key, X-Flight-Invite',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      },
    });
  const { pathname } = new URL(request.url);
  if (pathname === '/api/health' && request.method === 'GET')
    return json({ ok: true, stub: env.STUB_FLIGHT_API === 'true' }, 200, origin);
  const isInviteRoute = pathname === '/api/invites/redeem';
  const isSubmissionRoute = pathname === '/api/flight' || pathname === '/api/flights/batch';
  if (!isInviteRoute && !isSubmissionRoute) {
    return json({ error: 'Not found.' }, 404, origin);
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, origin);
  let uid: string;
  try {
    const authorization = request.headers.get('Authorization') || '';
    if (!isInviteRoute && env.STUB_FLIGHT_API === 'true' && !authorization) uid = 'dev-traveler';
    else if (!authorization.startsWith('Bearer '))
      return json({ error: 'Authentication required.' }, 401, origin);
    else uid = await verifyFirebaseToken(authorization.slice(7), env.FIREBASE_PROJECT_ID);
  } catch {
    return json({ error: 'Invalid authentication.' }, 401, origin);
  }
  let body: unknown;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    if (error instanceof RequestBodyTooLarge) {
      return json({ error: 'Request body is too large.' }, 413, origin);
    }
    return json({ error: 'Malformed JSON.' }, 400, origin);
  }
  const fetchDocument = (path: string, init?: RequestInit) =>
    firestoreFetch(env, env.FIREBASE_PROJECT_ID, path, init);
  try {
    if (isInviteRoute) {
      const code = body && typeof body === 'object' && 'code' in body ? body.code : undefined;
      const invite = await redeemInvite(fetchDocument, sha256, code, uid);
      if (!invite) {
        return json({ error: 'This invite is invalid, expired, or already claimed.' }, 403, origin);
      }
      return json(invite, 200, origin);
    }
    // Signing in proves identity. A claimed invite grants permission to submit live flights.
    if (env.STUB_FLIGHT_API !== 'true') {
      const inviteId = request.headers.get('X-Flight-Invite') || '';
      if (!(await hasActiveInvite(fetchDocument, inviteId, uid))) {
        return json({ error: 'A valid flight invitation is required.' }, 403, origin);
      }
    }
  } catch {
    return json({ error: 'Invitation service is temporarily unavailable.' }, 503, origin);
  }

  if (pathname === '/api/flight') {
    const result = await submitFlight(env, uid, request.headers.get('Idempotency-Key') || '', body);
    return json(result.body, result.status, origin);
  }
  const items = body && typeof body === 'object' && 'items' in body ? body.items : undefined;
  if (!Array.isArray(items) || items.length < 1 || items.length > 10)
    return json({ error: 'Batch must contain between 1 and 10 items.' }, 400, origin);
  const results = await submitBatch(items, (key, flight) => submitFlight(env, uid, key, flight));
  return json({ results }, 200, origin);
}

export default { fetch: handleRequest };
