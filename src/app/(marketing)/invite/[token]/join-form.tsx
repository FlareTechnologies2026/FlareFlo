'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { signOutNow } from '@/server/auth/actions';
import { joinTeam } from './actions';

interface JoinFormProps {
  token: string;
  userEmail: string;
  matches: boolean;
}

export function JoinForm({ token, userEmail, matches }: JoinFormProps) {
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  if (!matches) {
    return (
      <form action={signOutNow} className="grid gap-4">
        <p role="alert" className="break-words">
          You are signed in as {userEmail}. Sign out, then open the link again with the invited
          account.
        </p>
        <Button variant="outline">Sign out</Button>
      </form>
    );
  }
  return (
    <div className="grid gap-3">
      <Button
        size="lg"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await joinTeam(token);
            if (result && !result.ok) setError(result.message);
          })
        }
      >
        {pending ? 'Joining…' : 'Join the team'}
      </Button>
      {error && (
        <p role="alert" className="text-red text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
