import { loadEnvConfig } from '@next/env';
import { getEnv } from '@/lib/env';
import { log } from '@/server/log';
import { finishReporting, startReporting } from '@/server/report';
import { disconnectDb } from '@/server/db/connect';
import { finishDelivery, registerJobs, scheduleJobs } from '@/server/jobs';
import { getAgenda } from '@/server/jobs/agenda';

/** Background jobs run here, outside the web server. */
async function main() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');
  getEnv();
  await startReporting('worker');
  const agenda = await getAgenda();
  registerJobs(agenda);
  await agenda.start();
  await scheduleJobs(agenda);
  log.info('Worker ready');

  const stop = async () => {
    await agenda.stop(); // hands running jobs back, so the next worker picks them up at once
    await Promise.race([finishDelivery(), new Promise((done) => setTimeout(done, 35_000))]);
    await disconnectDb();
    await finishReporting();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

main().catch((error: unknown) => {
  // Our own message about the settings names the variables only, never their values.
  console.error('Worker failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
