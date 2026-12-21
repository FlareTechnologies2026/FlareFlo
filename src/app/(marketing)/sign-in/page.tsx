import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { signInWithGoogle } from '@/server/auth/actions';
import { getUser } from '@/server/auth/context';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({ searchParams }: PageProps<'/sign-in'>) {
  if (await getUser()) redirect('/');
  const { error } = await searchParams;
  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight">
        You don&apos;t need a sales team yet.
      </h1>
      <p className="text-muted-foreground mt-3 mb-6">
        FlareFlo finds buyers and investors, and writes to them the way you would.
      </p>
      {error && (
        <p role="alert" className="text-red mb-4 text-sm">
          {error === 'too_many'
            ? 'That was a lot of tries. Wait 15 minutes, then try again.'
            : "We couldn't sign you in. Try again."}
        </p>
      )}
      <form action={signInWithGoogle}>
        <Button size="lg" className="w-full">
          Continue with Google
        </Button>
      </form>
      <p className="text-muted-foreground mt-4 text-sm">
        We only ask for your name and email here. You connect Gmail later, if you want to.
      </p>
    </>
  );
}
