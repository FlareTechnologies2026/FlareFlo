'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { runAction } from '@/server/action-result';
import { getUser } from '@/server/auth/context';
import { connectDb } from '@/server/db/connect';
import { acceptInvite } from '@/server/services/team';

/** Uses `getUser`, not `requireWorkspace`, so a new person doesn't also get their own workspace. */
export async function joinTeam(token: unknown) {
  return runAction(async () => {
    const value = z.string().min(1).max(200).parse(token);
    const user = await getUser();
    if (!user) redirect('/sign-in');
    await connectDb();
    await acceptInvite(value, user);
    redirect('/');
  });
}
