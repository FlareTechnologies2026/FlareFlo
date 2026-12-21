'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useFailureToast } from '@/components/use-failure-toast';
import type { IntroView } from '@/lib/network';
import { answerIntro } from './actions';
import { Links } from './links';

export function Requests({ requests }: { requests: IntroView[] }) {
  const showFailure = useFailureToast();
  const [busy, setBusy] = useState('');

  async function answer({ id, name }: IntroView, accept: boolean) {
    setBusy(id);
    const result = await answerIntro(id, accept).catch(() => null);
    setBusy('');
    if (!result?.ok) return showFailure(result);
    toast.success(
      accept ? `You can both book a time now, ${name} too.` : `Declined. We don't tell ${name}.`,
    );
  }

  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle>
          <h2>1:1 requests for you</h2>
        </CardTitle>
        <p className="text-muted-foreground text-sm">
          Only you and the sender can read these. When you accept, you see each other&apos;s booking
          link and LinkedIn.
        </p>
      </CardHeader>
      <CardContent>
        <ul className="divide-y border-y">
          {requests.map((request) => (
            <li key={request.id} className="grid gap-2 py-4">
              <p className="break-words">
                <span className="font-semibold">{request.name}</span>, {request.company}{' '}
                <span className="text-muted-foreground text-sm">
                  {request.category}, {request.city}
                </span>
              </p>
              <p className="text-sm break-words whitespace-pre-line">{request.note}</p>
              {request.links ? (
                <Links links={request.links} />
              ) : (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    aria-label={`Accept ${request.name}`}
                    disabled={busy === request.id}
                    onClick={() => answer(request, true)}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Decline ${request.name}`}
                    disabled={busy === request.id}
                    onClick={() => answer(request, false)}
                  >
                    Decline
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
