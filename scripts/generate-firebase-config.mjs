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
  throw new Error('Set FIREBASE_API_KEY in .env or in the build environment. Copy .env.example to .env to get started.');
}

await writeFile(
  'src/app/firebase-config.generated.ts',
  `// Generated from the local build environment. Do not commit.\nexport const firebaseApiKey = ${JSON.stringify(apiKey)};\n`,
);
