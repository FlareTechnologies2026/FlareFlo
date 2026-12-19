import 'server-only';
import { MongoDBAdapter } from '@auth/mongodb-adapter';
import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';
import { getEnv } from '@/lib/env';
import { connectDb } from '@/server/db/connect';

export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const env = getEnv();
  return {
    secret: env.AUTH_SECRET,
    trustHost: true,
    adapter: MongoDBAdapter(async () => (await connectDb()).connection.getClient()),
    session: { strategy: 'database' },
    pages: { signIn: '/sign-in', error: '/sign-in' },
    providers: [
      Google({
        clientId: env.AUTH_GOOGLE_ID,
        clientSecret: env.AUTH_GOOGLE_SECRET,
        authorization: { params: { scope: 'openid email profile' } },
        // Sign-in doesn't need Google's tokens later, so they are never stored.
        account: () => ({}),
      }),
    ],
    callbacks: {
      signIn: ({ profile }) => profile?.email_verified === true,
    },
  };
});
