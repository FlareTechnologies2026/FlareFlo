import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';
import { AppError } from '@/lib/errors';

const context = new AsyncLocalStorage<{ requestId: string }>();

/**
 * One JSON line per event. Never log tokens, email addresses, message texts or deck texts: log ids
 * and codes. Lines of one request or job share a `requestId`.
 */
export const log = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  base: null,
  timestamp: pino.stdTimeFunctions.isoTime,
  mixin: () => ({ ...context.getStore() }),
});

export const withRequestId = <T>(requestId: string, work: () => Promise<T>) =>
  context.run({ requestId }, work);

/** The lines of the stack. A message can have lines that look like them, so it goes first. */
const placesIn = ({ stack = '', message }: Error) =>
  stack
    .replace(message, '')
    .split('\n')
    .filter((line) => /^\s+at .+:\d+:\d+\)?$/.test(line))
    .slice(0, 6)
    .map((line) => line.trim());

/**
 * What went wrong, without the message. Messages from MongoDB, Zod and other services can hold
 * email addresses or text, but the name, the code and the place in our code can't.
 */
export function describeError(error: unknown) {
  if (error instanceof AppError) return { code: error.code };
  if (!(error instanceof Error)) return { name: typeof error };
  const { code } = error as { code?: unknown };
  return {
    name: error.name,
    ...((typeof code === 'string' || typeof code === 'number') && { code }),
    at: placesIn(error),
  };
}
