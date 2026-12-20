import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

let localEnv = {};
try {
  localEnv = parseEnv(await readFile('.env', 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const apiKey = process.env['FIREBASE_API_KEY'] || localEnv.FIREBASE_API_KEY;
if (!apiKey) {
  throw new Error('Set FIREBASE_API_KEY in the local .env file or in the frontend build environment.');
}

// Local Angular development uses the proxy to reach the local API on port 8080.
const useLocalApi = process.argv.includes('--local-api');
const apiBaseUrl = useLocalApi
  ? ''
  : (process.env['API_BASE_URL'] || localEnv.API_BASE_URL || '').replace(/\/$/, '');

const generatedConfig = `// Generated from the local build environment. Do not commit.
export const firebaseApiKey = ${JSON.stringify(apiKey)};
export const apiBaseUrl = ${JSON.stringify(apiBaseUrl)};
`;

await writeFile('src/app/firebase-config.generated.ts', generatedConfig);
