/** Runs once when the server starts. A bad config stops the boot here, not on a user's request. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { getEnv } = await import('@/lib/env');
  // Auth.js builds its callback URLs from AUTH_URL. Keep one source of truth.
  process.env.AUTH_URL ??= getEnv().APP_URL;
}
