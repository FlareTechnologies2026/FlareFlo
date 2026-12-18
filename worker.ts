import { loadEnvConfig } from '@next/env';
import { getEnv } from '@/lib/env';
import { connectDb, disconnectDb } from '@/server/db/connect';

/** Background jobs run here. Phase 5 adds Agenda; for now it only proves the process works. */
async function main() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');
  getEnv();
  await connectDb();
  console.log('worker ready');

  const stop = async () => {
    await disconnectDb();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

main().catch((error: unknown) => {
  console.error('worker failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
