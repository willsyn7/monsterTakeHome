import { payload, validate, submitBatch, type SubmissionResult } from '../shared/flights';
import crypto from 'node:crypto';
import express from 'express';
import admin from 'firebase-admin';

export const app = express();
app.use(express.json({ limit: '32kb' }));

// Private traveler and submission responses must not be stored by shared caches.
app.use('/api', (_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  response.setHeader('Pragma', 'no-cache');
  response.setHeader('Expires', '0');
  next();
});

const memory = new Map<string, any>();

if (!admin.apps.length && (process.env['FIREBASE_CONFIG'] || process.env['K_SERVICE'])) {
  admin.initializeApp();
}

const db = admin.apps.length ? admin.firestore() : null;
const stub = process.env['STUB_FLIGHT_API'] === 'true';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const defaultFlightApiUrl = 'https://us-central1-crm-sdk.cloudfunctions.net/flightInfoChallenge';

interface AuthenticatedRequest extends express.Request {
  uid?: string;
}

async function requireUser(
  request: AuthenticatedRequest,
  response: express.Response,
  next: express.NextFunction,
): Promise<void> {
  try {
    if (stub) {
      request.uid = 'dev-traveler';
      next();
      return;
    }

    const authorization = request.get('authorization') || '';
    if (!authorization.startsWith('Bearer ')) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const decodedToken = await admin.auth().verifyIdToken(authorization.slice(7));
    request.uid = decodedToken.uid;
    next();
  } catch {
    response.status(401).json({ error: 'Invalid authentication.' });
  }
}

app.get('/api/health', (_request, response) => {
  response.json({ ok: true, stub });
});

const digest = (value: string): string => crypto.createHash('sha256').update(value).digest('hex');

export async function submitFlight(
  uid: string,
  key: string,
  flight: any,
): Promise<SubmissionResult> {
  if (!uuidPattern.test(key)) {
    return {
      status: 400,
      body: { state: 'failed', error: 'A valid UUID idempotency key is required.' },
    };
  }

  const errors = validate(flight);
  if (Object.keys(errors).length > 0) {
    return {
      status: 400,
      body: { state: 'failed', error: 'Please correct the highlighted fields.', fields: errors },
    };
  }

  if (!stub && (!process.env['FLIGHT_API_TOKEN'] || !process.env['CANDIDATE_NAME'])) {
    return {
      status: 503,
      body: { state: 'failed', error: 'Flight submission service is not configured.' },
    };
  }

  const data = payload(flight);
  const fingerprint = digest(JSON.stringify(data));
  const id = `${uid}:${key}`;
  let record: any;
  let isNewSubmission = false;
  let firestoreReference: admin.firestore.DocumentReference | undefined;

  try {
    if (db) {
      firestoreReference = db.collection('flightSubmissions').doc(digest(id));
      record = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(firestoreReference!);
        if (snapshot.exists) return snapshot.data();

        const newRecord = {
          uid,
          key,
          fingerprint,
          state: 'pending',
          at: Date.now(),
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        };

        transaction.create(firestoreReference!, newRecord);
        isNewSubmission = true;
        return newRecord;
      });
    } else {
      record = memory.get(id);
      if (!record) {
        record = { uid, key, fingerprint, state: 'pending', at: Date.now() };
        memory.set(id, record);
        isNewSubmission = true;
      }
    }
  } catch {
    return { status: 500, body: { state: 'failed', error: 'Could not record submission.' } };
  }

  if (record.fingerprint !== fingerprint) {
    return {
      status: 409,
      body: { state: 'failed', error: 'This key was already used for different details.' },
    };
  }

  if (!isNewSubmission) {
    if (record.state === 'success') {
      return { status: 200, body: { state: 'success' } };
    }
    if (record.state === 'failed') {
      return { status: 502, body: { state: 'failed', error: record.error } };
    }
    if (record.state === 'uncertain' || Date.now() - record.at > 120_000) {
      record.state = 'uncertain';
      return {
        status: 504,
        body: { state: 'uncertain', message: 'We couldn’t confirm receipt.' },
      };
    }

    return { status: 202, body: { state: 'pending' } };
  }

  try {
    if (!stub) {
      const response = await fetch(process.env['FLIGHT_API_URL'] || defaultFlightApiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          token: process.env['FLIGHT_API_TOKEN'] || '',
          candidate: process.env['CANDIDATE_NAME'] || '',
        },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(12_000),
      });

      if (!response.ok) {
        record.state = 'failed';
        record.error = 'Upstream rejected the flight submission.';
        if (db && firestoreReference) {
          await firestoreReference.update({ state: 'failed', error: record.error });
        }

        return { status: 502, body: { state: 'failed', error: record.error } };
      }
    }

    record.state = 'success';
    if (db && firestoreReference) {
      await firestoreReference.update({
        state: 'success',
        result: { state: 'success' },
        completedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }

    return { status: 200, body: { state: 'success' } };
  } catch {
    record.state = 'uncertain';
    if (db && firestoreReference) {
      await firestoreReference.update({ state: 'uncertain' }).catch(() => undefined);
    }

    return {
      status: 504,
      body: { state: 'uncertain', message: 'We couldn’t confirm receipt.' },
    };
  }
}

app.post('/api/flight', requireUser, async (request: AuthenticatedRequest, response) => {
  const result = await submitFlight(
    request.uid!,
    request.get('Idempotency-Key') || '',
    request.body,
  );
  response.status(result.status).json(result.body);
});

app.post('/api/flights/batch', requireUser, async (request: AuthenticatedRequest, response) => {
  const items = request.body?.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 10) {
    response.status(400).json({ error: 'Batch must contain between 1 and 10 items.' });
    return;
  }

  const results = await submitBatch(items, async (key, flight) => {
    const result = await submitFlight(request.uid!, key, flight);
    if (result.body.state === 'pending') result.body.state = 'in_progress';
    return result;
  });
  response.json({ results });
});

app.use(
  (
    error: any,
    _request: express.Request,
    response: express.Response,
    _next: express.NextFunction,
  ) => {
    if (error instanceof SyntaxError) {
      response.status(400).json({ error: 'Malformed JSON.' });
      return;
    }

    response.status(500).json({ error: 'Unexpected server error.' });
  },
);
