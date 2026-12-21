import { reportError } from '@/server/report';
import 'server-only';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { CONNECT_PAGES, type ConnectPage } from '@/lib/connect';
import { decrypt, encrypt } from '@/lib/crypto';
import { getEnv } from '@/lib/env';
import { AppError, Forbidden } from '@/lib/errors';
import { hasRole } from '@/lib/roles';
import { requireWorkspace } from './context';

const MAX_AGE_S = 15 * 60;
const cookieName = (provider: string) => `flareflo.connect.${provider}`;

const stateSchema = z.object({
  state: z.string(),
  userId: z.string(),
  workspaceId: z.string(),
  returnTo: z.enum(CONNECT_PAGES),
  expiresAt: z.number(),
  /** Anything the provider's own step needs back. */
  extra: z.string().default(''),
});

/**
 * Remembers who started connecting, in an encrypted cookie. Without it, someone could trick a user
 * into linking a stranger's account.
 */
export async function beginConnect(
  provider: string,
  who: { userId: string; workspaceId: string },
  returnTo: ConnectPage,
  extra = '',
) {
  const state = randomBytes(32).toString('base64url');
  const value = { ...who, state, returnTo, extra, expiresAt: Date.now() + MAX_AGE_S * 1000 };
  (await cookies()).set(cookieName(provider), encrypt(JSON.stringify(value)), {
    httpOnly: true,
    sameSite: 'lax', // the user comes back from another site
    secure: getEnv().APP_URL.startsWith('https://'),
    path: '/api/integrations',
    maxAge: MAX_AGE_S,
  });
  return state;
}

async function readState(provider: string) {
  const jar = await cookies();
  const raw = jar.get(cookieName(provider))?.value;
  jar.delete({ name: cookieName(provider), path: '/api/integrations' }); // works once
  if (!raw) return null;
  try {
    const saved = stateSchema.parse(JSON.parse(decrypt(raw)));
    return saved.expiresAt > Date.now() ? saved : null;
  } catch {
    return null;
  }
}

const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

interface Connected {
  by: { userId: string; workspaceId: string };
  params: URLSearchParams;
  code: string;
  extra: string;
}

/** Handles the user coming back from a provider. `finish` returns the key of a success message. */
export async function finishConnect(
  request: Request,
  provider: string,
  finish: (connected: Connected) => Promise<string>,
): Promise<never> {
  const { user, workspace, role } = await requireWorkspace();
  const params = new URL(request.url).searchParams;
  const saved = await readState(provider);
  const returnTo = saved?.returnTo ?? '/settings';
  let result: string;
  try {
    const mine = saved?.userId === user.id && saved.workspaceId === workspace.id;
    if (!saved || !mine || !same(params.get('state') ?? '', saved.state)) {
      throw new AppError('expired', 'This link expired.');
    }
    if (params.get('error')) throw new AppError('denied', 'The user said no.');
    if (!hasRole(role, 'admin')) throw new Forbidden();
    const code = params.get('code');
    if (!code) throw new AppError('other', 'No code.');
    const by = { userId: user.id, workspaceId: workspace.id };
    result = `connected=${await finish({ by, params, code, extra: saved.extra })}`;
  } catch (error) {
    if (!(error instanceof AppError)) reportError('Connecting a tool failed', error, { provider });
    result = `connect_error=${error instanceof AppError ? error.code : 'other'}`;
  }
  redirect(`${getEnv().APP_URL}${returnTo}?${result}`);
}
