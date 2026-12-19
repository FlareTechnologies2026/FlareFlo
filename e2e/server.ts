/** Builds and starts the app against a throwaway MongoDB. Playwright runs this. */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { FAKE_CLAUDE_PORT, startFakeClaude } from './fake-claude';
import { MONGO_PORT, MONGODB_URI } from './db';

const next = 'node_modules/next/dist/bin/next';
const env = {
  ...process.env,
  MONGODB_URI,
  AUTH_SECRET: randomBytes(32).toString('base64'),
  AUTH_GOOGLE_ID: 'e2e-client-id',
  AUTH_GOOGLE_SECRET: 'e2e-client-secret',
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  ANTHROPIC_API_KEY: 'e2e-key',
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${FAKE_CLAUDE_PORT}`,
  APP_URL: 'http://localhost:3100',
  AUTH_URL: 'http://localhost:3100',
};

async function main() {
  const build = spawnSync(process.execPath, [next, 'build'], { env, stdio: 'inherit' });
  if (build.status !== 0) process.exit(1);
  startFakeClaude();
  const mongo = await MongoMemoryServer.create({ instance: { port: MONGO_PORT } });
  const app = spawn(process.execPath, [next, 'start', '-p', '3100'], { env, stdio: 'inherit' });
  const stop = async () => {
    app.kill();
    await mongo.stop();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  app.once('exit', stop);
}

void main();
