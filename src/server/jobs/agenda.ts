import { MongoBackend } from '@agendajs/mongo-backend';
import { Agenda, backoffStrategies, type Job } from 'agenda';
import { AiOutputError, AppError, ProviderError, RateLimited } from '@/lib/errors';
import { connectDb } from '@/server/db/connect';

/** Every job and the data it carries. */
export interface Jobs {
  'score-leads': { workspaceId: string; leadIds: string[] };
  'score-investors': { workspaceId: string; leadIds: string[] };
  'write-messages': { workspaceId: string; batchId: string };
  /** `everything` is "Check now": look at all conversations, also ones checked recently. */
  'check-replies': { workspaceId: string; everything: boolean };
  'notify-intro': { requestId: string };
}

const MAX_RETRIES = 2;
const LOCK_MS = 60_000;

const store = globalThis as typeof globalThis & { __flarefloAgenda?: Promise<Agenda> };

/** One instance per process, on the app's own database connection. Only the worker starts it. */
export function getAgenda(): Promise<Agenda> {
  store.__flarefloAgenda ??= connectDb()
    .then(async ({ connection }) => {
      const agenda = new Agenda({
        backend: new MongoBackend({ mongo: connection.db! }),
        processEvery: 2000,
        defaultConcurrency: 3,
        defaultLockLifetime: LOCK_MS,
        removeOnComplete: true,
      });
      agenda.on('error', (error: Error) => console.error('Job queue error', error.message));
      await agenda.ready;
      return agenda;
    })
    .catch((error: unknown) => {
      store.__flarefloAgenda = undefined;
      throw error;
    });
  return store.__flarefloAgenda;
}

export async function enqueue<N extends keyof Jobs>(name: N, data: Jobs[N]) {
  await (await getAgenda()).now(name, data);
}

const canRetry = (error: unknown) =>
  !(error instanceof AppError) ||
  error instanceof RateLimited ||
  error instanceof ProviderError ||
  error instanceof AiOutputError;

/**
 * Registers a job. `work` can run more than once, so it must skip what is already done.
 * `giveUp` runs when there are no tries left, so nothing waits forever.
 */
export function defineJob<N extends keyof Jobs>(
  agenda: Agenda,
  name: N,
  work: (data: Jobs[N]) => Promise<void>,
  giveUp: (data: Jobs[N], error: unknown) => Promise<void>,
) {
  agenda.define<Jobs[N]>(
    name,
    async (job: Job<Jobs[N]>) => {
      // Keeps the job ours while it runs. If the worker dies, another one gets it after LOCK_MS.
      const heartbeat = setInterval(() => void job.touch().catch(() => {}), LOCK_MS / 3);
      const { data } = job.attrs;
      try {
        await work(data);
      } catch (error) {
        const last = (job.attrs.failCount ?? 0) >= MAX_RETRIES;
        console.error(`Job ${name} failed`, error instanceof AppError ? error.code : error);
        if (!last && canRetry(error)) throw error; // Agenda tries again
        await giveUp(data, error);
      } finally {
        clearInterval(heartbeat);
      }
    },
    { backoff: backoffStrategies.exponential({ delay: 10_000, maxRetries: MAX_RETRIES }) },
  );
}
