import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

const projectId = 'takehomemonster-33447';
const site = 'https://takehomemonster-33447.web.app';
const sevenDaysInMilliseconds = 7 * 24 * 60 * 60 * 1_000;
const expiresAt = Date.now() + sevenDaysInMilliseconds;
const code = randomBytes(32).toString('hex');
const inviteId = createHash('sha256').update(code).digest('hex');
const accessToken = execFileSync('gcloud', ['auth', 'print-access-token'], {
  encoding: 'utf8',
}).trim();

const collection =
  `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/flightInvites`;
const response = await fetch(`${collection}?documentId=${inviteId}`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ fields: { expiresAt: { integerValue: String(expiresAt) } } }),
});

if (!response.ok) {
  throw new Error(`Unable to create flight invite. Firestore returned HTTP ${response.status}.`);
}

// The fragment stays in the browser when it requests the page.
console.log(`${site}/review/#invite=${code}`);
console.log(`Expires ${new Date(expiresAt).toISOString()} (UTC)`);
