import { Heartbeat } from '@/server/db/models/heartbeat';
import { connectDb } from '@/server/db/connect';

const BEAT_EVERY_MS = 30_000;
const DEAD_AFTER_MS = 2 * 60_000;
const DB_TIMEOUT_MS = 5000;
let lastBeat = 0;

/** Called by the job that runs all the time, so it stops when jobs stop, not only the process. */
export async function beat() {
  if (Date.now() - lastBeat < BEAT_EVERY_MS) return;
  lastBeat = Date.now();
  await Heartbeat.updateOne({ _id: 'worker' }, { at: new Date() }, { upsert: true });
}

/** For the uptime monitor. Says what is wrong, and nothing else. */
export async function checkHealth() {
  const answer = (async () => {
    const { connection } = await connectDb();
    await connection.db!.admin().ping();
    const worker = await Heartbeat.findById('worker').lean();
    return { db: true, worker: Boolean(worker && Date.now() - +worker.at < DEAD_AFTER_MS) };
  })();
  const tooSlow = new Promise<{ db: boolean; worker: boolean }>((resolve) =>
    setTimeout(() => resolve({ db: false, worker: false }), DB_TIMEOUT_MS).unref(),
  );
  const { db, worker } = await Promise.race([answer, tooSlow]).catch(() => ({
    db: false,
    worker: false,
  }));
  return { ok: db && worker, db: db ? 'ok' : 'down', worker: worker ? 'ok' : 'down' };
}
