'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { RateLimited } from '@/lib/errors';
import { connectDb } from '@/server/db/connect';
import { takeOne } from '@/server/services/rate-limit';
import { signIn, signOut } from '.';

/** Nginx sets this header itself, so a visitor can't make one up. Without Nginx there is no limit. */
async function limitSignIn() {
  const ip = (await headers()).get('x-real-ip');
  if (!ip) return;
  await connectDb();
  const limit = {
    key: `sign-in:${ip}`,
    max: 20,
    windowMs: 15 * 60_000,
    message: 'Too many tries.',
  };
  await takeOne(limit).catch((error: unknown) => {
    if (error instanceof RateLimited) redirect('/sign-in?error=too_many');
    throw error;
  });
}

export async function signInWithGoogle() {
  await limitSignIn();
  await signIn('google', { redirectTo: '/' });
}

/** The token is bound on the server by the invite page. Auth.js only redirects within this app. */
export async function signInForInvite(token: string) {
  await limitSignIn();
  await signIn('google', { redirectTo: `/invite/${encodeURIComponent(token)}` });
}

export async function signOutNow() {
  await signOut({ redirectTo: '/sign-in' });
}
