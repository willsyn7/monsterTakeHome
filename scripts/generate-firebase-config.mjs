import {readFile, writeFile} from 'node:fs/promises';

let envFile = '';
try {
  envFile = await readFile('.env', 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const fileValue = envFile.match(/^\s*FIREBASE_API_KEY\s*=\s*(.*?)\s*$/m)?.[1]
  ?.replace(/^(?:"([^"]*)"|'([^']*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
const apiKey = process.env['FIREBASE_API_KEY'] || fileValue;
if (!apiKey) {
  throw new Error('Set FIREBASE_API_KEY in the local .env file or in the frontend build environment.');
}

let apiBaseUrl = process.env['API_BASE_URL'] || '';
if (!apiBaseUrl) {
  apiBaseUrl = envFile.match(/^\s*API_BASE_URL\s*=\s*(.*?)\s*$/m)?.[1]
    ?.replace(/^(?:"([^"]*)"|'([^']*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted) || '';
}
apiBaseUrl = apiBaseUrl.replace(/\/$/, '');

await writeFile(
  'src/app/firebase-config.generated.ts',
  `// Generated from the local build environment. Do not commit.\nexport const firebaseApiKey = ${JSON.stringify(apiKey)};\nexport const apiBaseUrl = ${JSON.stringify(apiBaseUrl)};\n`,
);
