const { spawn } = require('node:child_process');
const { join } = require('node:path');

const {
  ACCESS_DATABASE_URL, ACCESS_INTERNAL_KEY, AUTH0_AUDIENCE, AUTH0_ISSUER,
  DATABASE_URL, MATCHING_INTERNAL_KEY, PORT = '3000', REBUILD_VERSION, WEB_ORIGIN,
} = process.env;
if ([ACCESS_DATABASE_URL, ACCESS_INTERNAL_KEY, AUTH0_AUDIENCE, AUTH0_ISSUER, DATABASE_URL,
  MATCHING_INTERNAL_KEY, REBUILD_VERSION, WEB_ORIGIN].some((value) => !value?.trim()) ||
  DATABASE_URL === ACCESS_DATABASE_URL || MATCHING_INTERNAL_KEY === ACCESS_INTERNAL_KEY) {
  throw new Error('Set the preview origins, version, and separate database connections and internal keys');
}

const runtime = { NODE_ENV: process.env.NODE_ENV };
const services = {
  'access-main': {
    ACCESS_DATABASE_URL, ACCESS_INTERNAL_KEY, AUTH0_AUDIENCE, AUTH0_ISSUER,
    ACCESS_HOST: '127.0.0.1', ACCESS_PORT: '3001',
  },
  'matching-main': { MATCHING_INTERNAL_KEY, MATCHING_HOST: '127.0.0.1', MATCHING_PORT: '3002' },
  main: {
    ACCESS_INTERNAL_KEY, AUTH0_AUDIENCE, AUTH0_ISSUER, DATABASE_URL, MATCHING_INTERNAL_KEY,
    PORT, REBUILD_VERSION, WEB_ORIGIN,
    ACCESS_URL: 'http://127.0.0.1:3001', MATCHING_URL: 'http://127.0.0.1:3002',
  },
};

const children = new Set();
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 8000).unref();
}

process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
for (const [name, config] of Object.entries(services)) {
  const child = spawn(process.execPath, [join(__dirname, 'dist', `${name}.js`)], {
    stdio: 'inherit', env: { ...runtime, ...config },
  });
  children.add(child);
  child.on('error', (error) => {
    console.error(`Could not start ${name}: ${error.message}`);
    stop(1);
  });
  child.on('close', (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`${name} stopped (${signal ?? code})`);
      stop(1);
    }
  });
}
