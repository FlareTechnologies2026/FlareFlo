'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { ConnectGmailButton } from '@/components/connect-gmail-button';
import { NativeSelect } from '@/components/native-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { MailboxInfo } from '@/server/services/mailboxes';
import { disconnectMyGmail, setMailbox, stopReplyTracking } from './actions';

interface GmailToolProps {
  mailboxes: MailboxInfo[];
  senderId: string | null;
  userId: string;
  canManage: boolean;
}

/** Gmail is connected per person. One of the mailboxes sends for the whole workspace. */
export function GmailTool({ mailboxes, senderId, userId, canManage }: GmailToolProps) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const mine = mailboxes.find((box) => box.userId === userId);
  const sender = mailboxes.find((box) => box.userId === senderId);

  async function disconnect() {
    const ok = await confirm({
      title: 'Disconnect your Gmail?',
      text: 'FlareFlo can no longer use it. Approved emails that are not in Gmail yet wait here. Drafts and sent emails stay in Gmail.',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    startTransition(async () => {
      const result = await disconnectMyGmail();
      if (!result.ok) {
        toast.error(result.message);
      } else if (result.data.revoked) {
        toast.success('Gmail is disconnected.');
      } else {
        toast.warning(
          "Gmail is disconnected here, but Google didn't confirm. Remove FlareFlo at myaccount.google.com/connections too.",
        );
      }
    });
  }

  function stopReading() {
    startTransition(async () => {
      const result = await stopReplyTracking();
      if (result.ok) toast.success('Reply tracking is off. Sending still works.');
      else toast.error(result.message);
    });
  }

  function choose(id: string) {
    startTransition(async () => {
      const result = await setMailbox(id);
      if (result.ok) toast.success('Changed. New approvals go out from this Gmail.');
      else toast.error(result.message);
    });
  }

  return (
    <section aria-label="Gmail" className="grid gap-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">Gmail</p>
          <p className="text-muted-foreground text-sm break-words">
            {sender
              ? `Emails go out from ${sender.address}.`
              : 'Puts approved emails in your Gmail drafts, or sends them.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Badge
            variant={mine?.status === 'needs_reauth' ? 'destructive' : 'secondary'}
            className={mine?.status === 'connected' ? 'text-ok' : undefined}
          >
            {!mine ? 'Yours is not added' : mine.status === 'connected' ? 'Connected' : 'Reconnect'}
          </Badge>
          {canManage && mine?.status !== 'connected' && (
            <ConnectGmailButton from="/settings" again={Boolean(mine)} />
          )}
          {mine && (
            <Button variant="outline" size="sm" disabled={pending} onClick={disconnect}>
              Disconnect
            </Button>
          )}
        </div>
      </div>
      {canManage && mine?.status !== 'connected' && (
        <p className="text-muted-foreground text-sm">
          While FlareFlo is in testing, your Google account must be on our test list, and Google
          asks you to reconnect every 7 days.
        </p>
      )}
      {mine?.tracking && (
        <p className="text-muted-foreground text-sm">
          Reply tracking is on.{' '}
          <Button
            variant="link"
            className="text-ink h-auto p-0 underline"
            disabled={pending}
            onClick={stopReading}
          >
            Turn it off
          </Button>
        </p>
      )}
      {canManage && mailboxes.length > 1 && (
        <label className="flex flex-wrap items-center gap-3 text-sm font-semibold">
          Send from
          <NativeSelect
            value={senderId ?? ''}
            disabled={pending}
            onChange={(e) => choose(e.target.value)}
            className="max-w-full font-normal"
          >
            {mailboxes.map((box) => (
              <option key={box.userId} value={box.userId}>
                {box.name ? `${box.name} (${box.address})` : box.address}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
    </section>
  );
}
