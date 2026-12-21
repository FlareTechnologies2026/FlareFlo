'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConnectGmailButton } from '@/components/connect-gmail-button';
import { EmptyCard } from '@/components/empty-card';
import { Button } from '@/components/ui/button';
import { useFailureToast } from '@/components/use-failure-toast';
import { startTracking } from '@/server/auth/connect-actions';
import type { MailboxInfo } from '@/server/services/mailboxes';

interface TrackingCardProps {
  sender: MailboxInfo | null;
  tracking: boolean;
  isMine: boolean;
  isAdmin: boolean;
}

/** What has to happen before FlareFlo can look for replies. */
export function TrackingCard({ sender, tracking, isMine, isAdmin }: TrackingCardProps) {
  const router = useRouter();
  const showFailure = useFailureToast();
  const [busy, setBusy] = useState(false);

  async function turnOn() {
    setBusy(true);
    const result = await startTracking().catch(() => null);
    if (result?.ok && result.data.url) {
      window.location.assign(result.data.url);
      return;
    }
    setBusy(false);
    if (result?.ok) router.replace('/replies?connected=tracking');
    else showFailure(result);
  }

  if (!sender) {
    return (
      <EmptyCard
        title="Connect Gmail first"
        text="FlareFlo looks for replies to the emails it wrote with you."
      >
        {isAdmin ? (
          <ConnectGmailButton from="/replies" />
        ) : (
          <p className="text-sm">Your founder or an admin can connect it.</p>
        )}
      </EmptyCard>
    );
  }
  const owner = sender.name || sender.address;
  if (tracking) {
    return (
      <EmptyCard
        title="Gmail needs to be reconnected"
        text="Google no longer lets FlareFlo use your Gmail, so we can't look for new replies."
      >
        {isMine && isAdmin ? (
          <ConnectGmailButton from="/replies" again />
        ) : (
          <p className="text-sm">Ask {owner} to reconnect it.</p>
        )}
      </EmptyCard>
    );
  }
  return (
    <EmptyCard
      title="See who wrote back"
      text="FlareFlo reads only conversations it started, to spot replies."
    >
      {isMine && isAdmin ? (
        <>
          <Button onClick={turnOn} disabled={busy}>
            Turn on reply tracking
          </Button>
          <p className="text-muted-foreground max-w-[52ch] text-sm">
            Google will ask if FlareFlo may read your email, because it has no smaller permission
            for this.
          </p>
        </>
      ) : (
        <p className="text-sm">
          Emails go out from {owner}&apos;s Gmail. Ask them to turn on reply tracking.
        </p>
      )}
    </EmptyCard>
  );
}
