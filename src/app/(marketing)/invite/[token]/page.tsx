import type { Metadata } from 'next';
import { Button } from '@/components/ui/button';
import { connectDb } from '@/server/db/connect';
import { signInForInvite } from '@/server/auth/actions';
import { getUser } from '@/server/auth/context';
import { findInvite } from '@/server/services/team';
import { JoinForm } from './join-form';

export const metadata: Metadata = { title: 'Join a team', referrer: 'no-referrer' };

export default async function InvitePage({ params }: PageProps<'/invite/[token]'>) {
  const { token } = await params;
  await connectDb();
  const [invite, user] = await Promise.all([findInvite(token), getUser()]);

  if (!invite) {
    return (
      <>
        <h1 className="text-2xl font-bold">This invite doesn&apos;t work anymore</h1>
        <p className="text-muted-foreground mt-2">
          It was used, cancelled or is older than 7 days. Ask for a new link.
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-bold break-words">Join {invite.workspaceName}</h1>
      <p className="text-muted-foreground mt-2 mb-6 break-words">
        This invite is for {invite.email}. You will join as{' '}
        {invite.role === 'admin' ? 'an admin' : 'a member'}.
      </p>
      {!user ? (
        <form action={signInForInvite.bind(null, token)}>
          <Button size="lg" className="w-full">
            Continue with Google
          </Button>
        </form>
      ) : (
        <JoinForm
          token={token}
          userEmail={user.email}
          matches={user.email.toLowerCase() === invite.email}
        />
      )}
    </>
  );
}
