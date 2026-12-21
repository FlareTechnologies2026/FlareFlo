import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { getEnv } from '@/lib/env';
import { Forbidden } from '@/lib/errors';
import { hasRole, type Role } from '@/lib/roles';
import { connectDb } from '@/server/db/connect';
import { resolveWorkspace, type SessionUser } from '@/server/services/workspaces';
import { auth } from '.';

/** The signed-in user, or null. Use it only where no workspace is needed, such as invites. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const user = (await auth())?.user;
  if (!user?.id || !user.email) return null;
  return {
    id: user.id,
    name: user.name ?? '',
    email: user.email,
    ...(user.image ? { image: user.image } : {}),
  };
});

/** Call this first in every page, server action and route handler of the signed-in area. */
export const requireWorkspace = cache(async () => {
  const user = await getUser();
  if (!user) redirect('/sign-in');
  await connectDb();
  return { user, ...(await resolveWorkspace(user)) };
});

/** For FlareFlo's own team, listed in FLARE_ADMIN_EMAILS. Others see a normal "not found" page. */
export async function requireFlareAdmin() {
  const context = await requireWorkspace();
  if (!isFlareAdmin(context.user.email)) notFound();
  return context;
}

export const isFlareAdmin = (email: string) =>
  getEnv().FLARE_ADMIN_EMAILS.includes(email.toLowerCase());

/** Like `requireWorkspace`, but throws a 403 when the user's role is too low. */
export async function requireRole(minimum: Role) {
  const context = await requireWorkspace();
  if (!hasRole(context.role, minimum)) throw new Forbidden();
  return context;
}
