import { describeError, log } from './log';

type Sentry = typeof import('@sentry/node');
let sentry: Sentry | undefined;

/** Call once at boot. Without SENTRY_DSN, errors only go to the log. */
export async function startReporting(service: 'web' | 'worker') {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  const loaded = await import('@sentry/node');
  // No automatic collecting: it would add request data, which can be personal.
  loaded.init({ dsn, defaultIntegrations: false, serverName: service });
  sentry = loaded;
}

/** For errors nobody expected. Logs them, and tells Sentry if it is set up. */
export function reportError(
  message: string,
  error: unknown,
  details: Record<string, unknown> = {},
) {
  const what = describeError(error);
  log.error({ ...details, error: what }, message);
  if (!sentry) return;
  // Sentry gets the same facts as the log, not the original message.
  const clean = new Error(message);
  clean.name = 'name' in what ? String(what.name) : 'AppError';
  if (error instanceof Error && 'at' in what) {
    clean.stack = [`${clean.name}: ${message}`, ...(what.at ?? []).map((l) => `    ${l}`)].join(
      '\n',
    );
  }
  sentry.captureException(clean, {
    extra: { ...details, code: 'code' in what ? what.code : null },
  });
}

/** Before a process stops, so the last errors still arrive. */
export const finishReporting = async () => void (await sentry?.close(2000));
