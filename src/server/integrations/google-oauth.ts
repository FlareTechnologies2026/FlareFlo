import { log } from '@/server/log';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { AppError, NeedsReauth, ProviderError } from '@/lib/errors';

const TIMEOUT_MS = 20_000;

export const GMAIL_COMPOSE = 'https://www.googleapis.com/auth/gmail.compose';

/** Asked for only when someone turns on reply tracking. */
export const GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly';

/** In tests, one stand-in server plays all of Google. */
export const googleUrl = (host: string, path: string) =>
  `${getEnv().GOOGLE_BASE_URL ?? `https://${host}`}${path}`;

export const googleRedirectUri = () => `${getEnv().APP_URL}/api/integrations/gmail/callback`;

/** Where to send the user so they can give access. `consent` makes Google return a refresh token. */
export function googleAuthUrl(state: string, scopes: string[], loginHint?: string) {
  const params = new URLSearchParams({
    client_id: getEnv().AUTH_GOOGLE_ID,
    redirect_uri: googleRedirectUri(),
    response_type: 'code',
    scope: ['openid', 'email', ...scopes].join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
    ...(loginHint && { login_hint: loginHint }),
  });
  return `${googleUrl('accounts.google.com', '/o/oauth2/v2/auth')}?${params}`;
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().default(''),
});

const noAnswer = () => new ProviderError("Google didn't answer. Try again in a moment.");

async function askForToken(params: Record<string, string>) {
  const { AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET } = getEnv();
  let status: number;
  let body: unknown;
  try {
    const response = await fetch(googleUrl('oauth2.googleapis.com', '/token'), {
      method: 'POST',
      body: new URLSearchParams({
        client_id: AUTH_GOOGLE_ID,
        client_secret: AUTH_GOOGLE_SECRET,
        ...params,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
      cache: 'no-store',
    });
    status = response.status;
    body = await response.json();
  } catch {
    throw noAnswer();
  }
  const token = tokenSchema.safeParse(body);
  if (status === 200 && token.success) {
    const { access_token, expires_in, refresh_token, scope } = token.data;
    return {
      accessToken: access_token,
      expiresAt: Date.now() + expires_in * 1000,
      refreshToken: refresh_token,
      scopes: scope.split(' ').filter(Boolean),
    };
  }
  const reason = z.object({ error: z.string() }).safeParse(body).data?.error;
  log.error({ status, reason }, 'Google token error');
  if (reason === 'invalid_grant') {
    throw new NeedsReauth('Google no longer lets FlareFlo use your Gmail. Reconnect it.');
  }
  if (status >= 500 || status === 429) throw noAnswer();
  throw new AppError(
    'google_setup',
    "FlareFlo's Google setup has a problem. Contact support.",
    500,
  );
}

export const exchangeCode = (code: string) =>
  askForToken({ grant_type: 'authorization_code', code, redirect_uri: googleRedirectUri() });

export const refreshAccess = (refreshToken: string) =>
  askForToken({ grant_type: 'refresh_token', refresh_token: refreshToken });

/** Tells Google to forget the access. Returns false if Google couldn't confirm it. */
export async function revokeAccess(token: string) {
  try {
    const response = await fetch(googleUrl('oauth2.googleapis.com', '/revoke'), {
      method: 'POST',
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
    return response.ok || response.status === 400; // 400: it was already gone
  } catch {
    return false;
  }
}
