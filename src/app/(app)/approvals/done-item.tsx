'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useFailureToast } from '@/components/use-failure-toast';
import { QUEUE_STATUS_LABEL, type OnApprove, type QueueCard } from '@/lib/queue';
import type { ActionResult } from '@/server/action-result';
import { retryMessage, skipMessage } from './actions';

interface DoneItemProps {
  item: QueueCard;
  onApprove: OnApprove;
  isAdmin: boolean;
}

export function DoneItem({ item, onApprove, isAdmin }: DoneItemProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const showFailure = useFailureToast();
  const [busy, setBusy] = useState(false);
  const failed = item.status === 'failed';

  async function run(action: () => Promise<ActionResult>, done: string) {
    setBusy(true);
    const result = await action().catch(() => null);
    setBusy(false);
    if (result?.ok) toast.success(done);
    else showFailure(result);
    router.refresh();
  }

  async function retry() {
    if (item.unsure) {
      const ok = await confirm({
        title: `Is it missing from your Gmail?`,
        text: `Look for the email to ${item.to} in Sent and Drafts first. If it is there, trying again writes to them twice.`,
        confirmLabel: "It isn't there, try again",
      });
      if (!ok) return;
    }
    await run(() => retryMessage(item.id, onApprove, item.unsure), 'Trying again.');
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
      <div className="min-w-0 break-words">
        <b>{item.name}</b>
        {item.company && ` · ${item.company}`}
        {failed && <p className="text-red">{item.error}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {item.viewUrl && (
          <a
            href={item.viewUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4"
          >
            Open in Gmail
          </a>
        )}
        {failed && isAdmin && (
          <Button variant="outline" size="sm" disabled={busy} onClick={retry}>
            Retry
          </Button>
        )}
        {failed && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => run(() => skipMessage(item.id), `Skipped ${item.name}.`)}
          >
            Skip
          </Button>
        )}
        <Badge variant={failed ? 'destructive' : 'secondary'}>
          {item.held ? 'Approved, waiting for Gmail' : QUEUE_STATUS_LABEL[item.status]}
        </Badge>
      </div>
    </li>
  );
}
