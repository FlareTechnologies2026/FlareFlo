import { RateLimited } from '@/lib/errors';
import { RateCount } from '@/server/db/models/rate-count';

interface Limit {
  /** What is limited, and for whom, such as `intro:<userId>`. */
  key: string;
  max: number;
  windowMs: number;
  message: string;
}

/**
 * Counts one use, or throws when there are none left. The count is in MongoDB, so it holds across
 * servers and restarts. Returns a function that gives the use back, for work that didn't happen.
 */
export async function takeOne({ key, max, windowMs, message }: Limit) {
  const window = Math.floor(Date.now() / windowMs);
  const filter = { key: `${key}:${window}` };
  await RateCount.init();
  const add = () =>
    RateCount.findOneAndUpdate(
      filter,
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 1) * windowMs) } },
      { upsert: true, returnDocument: 'after' },
    ).orFail();
  const { count } = await add().catch((error: { code?: number }) => {
    if (error.code === 11000) return add(); // two first uses at the same moment
    throw error;
  });
  const giveBack = async () => {
    await RateCount.updateOne(filter, { $inc: { count: -1 } });
  };
  if (count > max) {
    await giveBack();
    throw new RateLimited(message);
  }
  return giveBack;
}
