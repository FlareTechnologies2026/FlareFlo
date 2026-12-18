'use server';

import { signIn, signOut } from '.';

export async function signInWithGoogle() {
  await signIn('google', { redirectTo: '/' });
}

/** The token is bound on the server by the invite page. Auth.js only redirects within this app. */
export async function signInForInvite(token: string) {
  await signIn('google', { redirectTo: `/invite/${encodeURIComponent(token)}` });
}

export async function signOutNow() {
  await signOut({ redirectTo: '/sign-in' });
}
