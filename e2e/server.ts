/** Builds and starts the app against a throwaway MongoDB. Playwright runs this. */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { FAKE_APOLLO_PORT, startFakeApollo } from './fake-apollo';
import { FAKE_CLAUDE_PORT, startFakeClaude } from './fake-claude';
import { FAKE_GOOGLE_URL, startFakeGoogle } from './fake-google';
import { FAKE_S3_URL, startFakeS3 } from './fake-s3';
import { FAKE_SES_URL, startFakeSes } from './fake-ses';
import { FAKE_ZOHO_URL, startFakeZoho } from './fake-zoho';
import { ADMIN_EMAIL, MONGO_PORT, MONGODB_URI } from './db';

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
  APOLLO_BASE_URL: `http://127.0.0.1:${FAKE_APOLLO_PORT}`,
  GOOGLE_BASE_URL: FAKE_GOOGLE_URL,
  ZOHO_BASE_URL: FAKE_ZOHO_URL,
  ZOHO_CLIENT_ID: 'e2e-zoho-id',
  ZOHO_CLIENT_SECRET: 'e2e-zoho-secret',
  S3_BUCKET: 'e2e-decks',
  AWS_REGION: 'ap-south-1',
  S3_BASE_URL: FAKE_S3_URL,
  SES_BASE_URL: FAKE_SES_URL,
  SES_FROM: 'FlareFlo <club@flaretechnologies.in>',
  FLARE_ADMIN_EMAILS: ADMIN_EMAIL,
  AWS_ACCESS_KEY_ID: 'e2e',
  AWS_SECRET_ACCESS_KEY: 'e2e',
  APP_URL: 'http://localhost:3100',
  AUTH_URL: 'http://localhost:3100',
};

async function main() {
  const build = spawnSync(process.execPath, [next, 'build'], { env, stdio: 'inherit' });
  if (build.status !== 0) process.exit(1);
  // The worker as it runs in production, which can fail where tsx doesn't.
  const bundle = spawnSync(process.execPath, ['node_modules/tsup/dist/cli-default.js'], { env });
  if (bundle.status !== 0) process.exit(1);
  startFakeClaude();
  startFakeApollo();
  startFakeGoogle();
  startFakeZoho();
  startFakeS3();
  startFakeSes();
  const mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 }, // transactions need one
    instanceOpts: [{ port: MONGO_PORT }],
  });
  const app = spawn(process.execPath, [next, 'start', '-p', '3100'], { env, stdio: 'inherit' });
  const worker = spawn(process.execPath, ['dist/worker.js'], {
    env,
    stdio: 'inherit',
  });
  const stop = async () => {
    app.kill();
    worker.kill();
    await mongo.stop();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  app.once('exit', stop);
}

void main();
