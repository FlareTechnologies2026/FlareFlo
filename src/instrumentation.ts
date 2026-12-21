import type { Instrumentation } from 'next';

/** Runs once when the server starts. A bad config stops the boot here, not on a user's request. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { getEnv } = await import('@/lib/env');
  // Auth.js builds its callback URLs from AUTH_URL. Keep one source of truth.
  process.env.AUTH_URL ??= getEnv().APP_URL;
  const { startReporting } = await import('@/server/report');
  await startReporting('web');
}

/** Errors in pages. Server actions and routes report their own. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportError } = await import('@/server/report');
  reportError('Page failed', error, {
    route: context.routePath, // without the ids and search words of the real address
    method: request.method,
    requestId: request.headers['x-request-id'],
  });
};
