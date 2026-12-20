interface Env {
  FIRESTORE: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
  FIREBASE_PROJECT_ID: string;
  ALLOWED_ORIGIN: string;
  STUB_FLIGHT_API?: string;
  FLIGHT_API_URL?: string;
  FLIGHT_API_TOKEN?: string;
  CANDIDATE_NAME?: string;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const jwksUrl = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const encoder = new TextEncoder();
const firestoreDatabaseRoot = (projectId: string) => `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)`;
const firestoreRoot = (projectId: string) => `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;

function firestoreFields(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (typeof item === 'string') return [key, { stringValue: item }];
    if (typeof item === 'number') return [key, { integerValue: String(item) }];
    if (typeof item === 'boolean') return [key, { booleanValue: item }];
    if (item && typeof item === 'object' && !Array.isArray(item)) return [key, { mapValue: { fields: firestoreFields(item as Record<string, unknown>) } }];
    if (Array.isArray(item)) return [key, { arrayValue: { values: item.map(value => firestoreValue(value)) } }];
    return [key, { nullValue: null }];
  }));
}

function firestoreValue(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (value && typeof value === 'object' && !Array.isArray(value)) return { mapValue: { fields: firestoreFields(value as Record<string, unknown>) } };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(firestoreValue) } };
  return { nullValue: null };
}

function readFirestoreFields(fields: Record<string, any> = {}): Record<string, any> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => {
    return [key, readFirestoreValue(value)];
  }));
}

function readFirestoreValue(value: Record<string, any>): any {
  const kind = Object.keys(value || {}).find(name => name.endsWith('Value'));
  const raw = kind ? value[kind] : null;
  if (kind === 'integerValue') return Number(raw);
  if (kind === 'mapValue') return readFirestoreFields(raw?.fields);
  if (kind === 'arrayValue') return (raw?.values || []).map(readFirestoreValue);
  return raw;
}

async function firestoreFetch(env: Env, projectId: string, path: string, init?: RequestInit): Promise<Response> {
  return env.FIRESTORE.fetch(`${firestoreRoot(projectId)}/${path}`, init);
}

async function createSubmission(env: Env, projectId: string, id: string, value: Record<string, unknown>): Promise<boolean> {
  const response = await env.FIRESTORE.fetch(`${firestoreDatabaseRoot(projectId)}/documents:commit`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: [{
      update: { name: `${firestoreRoot(projectId)}/flightSubmissions/${id}`, fields: firestoreFields(value) },
      currentDocument: { exists: false },
    }] }),
  });
  return response.ok;
}

async function getSubmission(env: Env, projectId: string, id: string): Promise<Record<string, any> | null> {
  const response = await firestoreFetch(env, projectId, `flightSubmissions/${id}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Firestore read failed');
  const document = await response.json() as { fields?: Record<string, any> };
  return readFirestoreFields(document.fields);
}

async function updateSubmission(env: Env, projectId: string, id: string, updates: Record<string, unknown>): Promise<void> {
  const response = await env.FIRESTORE.fetch(`${firestoreDatabaseRoot(projectId)}/documents:commit`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: [{
      update: { name: `${firestoreRoot(projectId)}/flightSubmissions/${id}`, fields: firestoreFields(updates) },
      updateMask: { fieldPaths: Object.keys(updates) },
      currentDocument: { exists: true },
    }] }),
  });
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

function validate(x: any): Record<string, string> {
  const errors: Record<string, string> = {};
  const date = typeof x?.arrivalDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.arrivalDate)
    && !Number.isNaN(Date.parse(x.arrivalDate)) && new Date(x.arrivalDate).toISOString().slice(0, 10) === x.arrivalDate;
  if (typeof x?.airline !== 'string' || !x.airline.trim()) errors.airline = 'Airline is required.';
  if (typeof x?.flightNumber !== 'string' || !x.flightNumber.trim()) errors.flightNumber = 'Flight number is required.';
  if (!date) errors.arrivalDate = 'Use a real date in YYYY-MM-DD format.';
  if (typeof x?.arrivalTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(x.arrivalTime)) errors.arrivalTime = 'Use local time in HH:mm format.';
  if (typeof x?.numOfGuests !== 'number' || !Number.isInteger(x.numOfGuests) || x.numOfGuests < 1) errors.numOfGuests = 'Enter a positive whole number.';
  if (x?.comments !== undefined && typeof x.comments !== 'string') errors.comments = 'Comments must be text.';
  return errors;
}

function payload(x: any): Record<string, unknown> {
  const result: Record<string, unknown> = {
    airline: x.airline.trim(), flightNumber: x.flightNumber.trim(), arrivalDate: x.arrivalDate,
    arrivalTime: x.arrivalTime, numOfGuests: x.numOfGuests,
  };
  if (typeof x.comments === 'string' && x.comments.trim()) result.comments = x.comments.trim();
  return result;
}

async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function verifyFirebaseToken(token: string, projectId: string): Promise<string> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid token');
  const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string'
    || claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`
    || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128
    || typeof claims.exp !== 'number' || claims.exp <= now
    || typeof claims.iat !== 'number' || claims.iat > now + 60) throw new Error('Invalid token');
  const response = await fetch(jwksUrl, { cf: { cacheTtl: 3600, cacheEverything: true } } as any);
  if (!response.ok) throw new Error('Token keys unavailable');
  const jwks = await response.json() as { keys: Array<JsonWebKey & { kid?: string }> };
  const key = jwks.keys.find(candidate => candidate.kid === header.kid && candidate.kty === 'RSA');
  if (!key) throw new Error('Unknown token key');
  const publicKey = await crypto.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, decodeBase64Url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new Error('Invalid token');
  return claims.sub;
}

async function submitFlight(env: Env, uid: string, key: string, flight: unknown): Promise<{ status: number; body: any }> {
  if (!uuidPattern.test(key)) return { status: 400, body: { state: 'failed', error: 'A valid UUID idempotency key is required.' } };
  const errors = validate(flight);
  if (Object.keys(errors).length) return { status: 400, body: { state: 'failed', error: 'Please correct the highlighted fields.', fields: errors } };
  const stub = env.STUB_FLIGHT_API === 'true';
  if (!stub && (!env.FLIGHT_API_TOKEN || !env.CANDIDATE_NAME)) return { status: 503, body: { state: 'failed', error: 'Flight submission service is not configured.' } };
  const data = payload(flight);
  const fingerprint = await sha256(JSON.stringify(data));
  const id = await sha256(`${uid}:${key}`);
  const now = Date.now();
  const record: Record<string, any> = { uid, idempotencyKey: key, fingerprint, state: 'pending', createdAt: now, updatedAt: now };
  let winner = false;
  try {
    winner = await createSubmission(env, env.FIREBASE_PROJECT_ID, id, { ...record, flight: data });
    const stored = winner ? record : await getSubmission(env, env.FIREBASE_PROJECT_ID, id);
    if (!stored) return { status: 500, body: { state: 'failed', error: 'Could not record submission.' } };
    if (stored.fingerprint !== fingerprint) return { status: 409, body: { state: 'failed', error: 'This key was already used for different details.' } };
    if (!winner) {
      if (stored.state === 'success') return { status: 200, body: { state: 'success' } };
      if (stored.state === 'failed') return { status: 502, body: { state: 'failed', error: stored.error } };
      if (stored.state === 'uncertain' || now - stored.updatedAt > 120_000) return { status: 504, body: { state: 'uncertain', message: 'We couldn’t confirm receipt.' } };
      return { status: 202, body: { state: 'pending' } };
    }
    if (!stub) {
      const response = await fetch(env.FLIGHT_API_URL || 'https://us-central1-crm-sdk.cloudfunctions.net/flightInfoChallenge', {
        method: 'POST', headers: { 'Content-Type': 'application/json', token: env.FLIGHT_API_TOKEN!, candidate: env.CANDIDATE_NAME! },
        body: JSON.stringify(data), signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) {
        await updateSubmission(env, env.FIREBASE_PROJECT_ID, id, { state: 'failed', error: 'Upstream rejected the flight submission.', updatedAt: Date.now() });
        return { status: 502, body: { state: 'failed', error: 'Upstream rejected the flight submission.' } };
      }
    }
    await updateSubmission(env, env.FIREBASE_PROJECT_ID, id, { state: 'success', updatedAt: Date.now() });
    return { status: 200, body: { state: 'success' } };
  } catch {
    if (winner) await updateSubmission(env, env.FIREBASE_PROJECT_ID, id, { state: 'uncertain', updatedAt: Date.now() }).catch(() => undefined);
    return { status: 504, body: { state: 'uncertain', message: 'We couldn’t confirm receipt.' } };
  }
}

async function handler(request: Request, env: Env): Promise<Response> {
  const origin = request.headers.get('Origin') || '';
  const allowedOrigins = (env.ALLOWED_ORIGIN || '').split(',').map(value => value.trim()).filter(Boolean);
  if (origin && !allowedOrigins.includes(origin)) return json({ error: 'Origin not allowed.' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key', 'Access-Control-Max-Age': '86400', Vary: 'Origin',
  } });
  const url = new URL(request.url);
  if (url.pathname === '/api/health' && request.method === 'GET') return json({ ok: true, stub: env.STUB_FLIGHT_API === 'true' }, 200, origin);
  if (url.pathname !== '/api/flight' && url.pathname !== '/api/flights/batch') return json({ error: 'Not found.' }, 404, origin);
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, origin);
  let body: any;
  try {
    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > 32 * 1024) return json({ error: 'Request body is too large.' }, 413, origin);
    body = await request.json();
  } catch { return json({ error: 'Malformed JSON.' }, 400, origin); }
  let uid: string;
  try {
    const authorization = request.headers.get('Authorization') || '';
    if (env.STUB_FLIGHT_API === 'true' && !authorization) uid = 'dev-traveler';
    else if (!authorization.startsWith('Bearer ')) return json({ error: 'Authentication required.' }, 401, origin);
    else uid = await verifyFirebaseToken(authorization.slice(7), env.FIREBASE_PROJECT_ID);
  } catch { return json({ error: 'Invalid authentication.' }, 401, origin); }
  if (url.pathname === '/api/flight') {
    const result = await submitFlight(env, uid, request.headers.get('Idempotency-Key') || '', body);
    return json(result.body, result.status, origin);
  }
  const items = body?.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 10) return json({ error: 'Batch must contain between 1 and 10 items.' }, 400, origin);
  const results = new Array<any>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      const item = items[index];
      if (!item || typeof item !== 'object' || Array.isArray(item) || !('idempotencyKey' in item) || !('flight' in item)) {
        results[index] = { index, state: 'invalid', error: 'Each item must include flight and idempotencyKey.' };
        continue;
      }
      const result = await submitFlight(env, uid, item.idempotencyKey, item.flight);
      results[index] = { index,
        state: result.body.state === 'success' ? 'confirmed' : result.body.state === 'failed'
          ? (result.status === 502 ? 'rejected' : result.status === 400 || result.status === 409 ? 'invalid' : 'not_attempted')
          : result.body.state,
        ...(result.body.error ? { error: result.body.error } : {}),
        ...(result.body.message ? { message: result.body.message } : {}),
        ...(result.body.fields ? { fields: result.body.fields } : {}),
      };
    }
  }));
  return json({ results }, 200, origin);
}

export default { fetch: handler };
