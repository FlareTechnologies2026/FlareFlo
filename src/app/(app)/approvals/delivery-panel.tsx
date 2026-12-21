'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { ConnectGmailButton } from '@/components/connect-gmail-button';
import { Button } from '@/components/ui/button';
import { useFailureToast } from '@/components/use-failure-toast';
import type { OnApprove } from '@/lib/queue';
import type { ActionResult } from '@/server/action-result';
import type { Delivery } from '@/server/services/delivery';
import { deliverHeld, pauseSending } from './actions';

const POLL_MS = 4000;
const emails = (n: number) => `${n} ${n === 1 ? 'email' : 'emails'}`;

interface DeliveryPanelProps {
  delivery: Delivery;
  onApprove: OnApprove;
  isAdmin: boolean;
  userId: string;
}

/** What is happening between FlareFlo and Gmail, and what the founder can do about it. */
export function DeliveryPanel({ delivery, onApprove, isAdmin, userId }: DeliveryPanelProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const showFailure = useFailureToast();
  const [busy, setBusy] = useState(false);
  const { stopped, gmail, held, drafting, sendsLeft, paused, limitReached } = delivery;
  const moving = !stopped && (drafting > 0 || (sendsLeft > 0 && !paused && !limitReached));

  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [moving, router]);

  async function run(action: () => Promise<ActionResult<unknown>>, done: string) {
    setBusy(true);
    const result = await action().catch(() => null);
    setBusy(false);
    if (result?.ok) toast.success(done);
    else showFailure(result);
    router.refresh();
  }

  async function release() {
    const send = onApprove === 'send';
    const ok = await confirm({
      title: send ? `Send ${emails(held)} now?` : `Save ${emails(held)} to your Gmail drafts?`,
      text: send
        ? `They go out from ${gmail?.address}, one every 20 to 60 seconds.`
        : 'You approved these before. Nothing is sent until you send it from Gmail.',
      confirmLabel: send ? 'Send them' : 'Save them',
    });
    if (ok) await run(() => deliverHeld(held, onApprove), 'On their way to Gmail.');
  }

  return (
    <>
      {stopped && (
        <Panel
          title="Email is stopped for now"
          text="The FlareFlo team paused all email. What you approve waits here, and goes out when it is back on."
        />
      )}
      {!gmail && (
        <Panel
          title="Connect your Gmail"
          text="Approved emails go to your own Gmail. Until you connect it, they wait here and nothing is sent."
          note="While FlareFlo is in testing, your Google account must be on our test list."
        >
          {isAdmin ? <ConnectGmailButton from="/approvals" /> : <AskAdmin />}
        </Panel>
      )}
      {gmail?.status === 'needs_reauth' && (
        <Panel
          title="Reconnect Gmail"
          text={`Google ended FlareFlo's access to ${gmail.address}. Approved emails wait here until it is back.`}
        >
          {!isAdmin ? (
            <AskAdmin />
          ) : gmail.userId === userId ? (
            <ConnectGmailButton from="/approvals" again />
          ) : (
            <p className="text-sm">
              Ask {gmail.name || gmail.address} to reconnect it, or pick another mailbox in
              Settings.
            </p>
          )}
        </Panel>
      )}
      {gmail?.status === 'connected' && held > 0 && (
        <Panel
          title={`${emails(held)} approved, not in Gmail yet`}
          text="You approved these while Gmail wasn't connected."
        >
          {isAdmin ? (
            <Button size="sm" disabled={busy} onClick={release}>
              {onApprove === 'send' ? `Send ${held}` : `Save ${held} to drafts`}
            </Button>
          ) : (
            <AskAdmin />
          )}
        </Panel>
      )}
      {!stopped && drafting > 0 && <Panel title={`Saving ${emails(drafting)} to Gmail drafts…`} />}
      {!stopped && (sendsLeft > 0 || paused) && (
        <Panel title={sendingTitle(delivery)} text={sendingText(delivery)}>
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                run(
                  () => pauseSending(!paused),
                  paused ? 'Sending again.' : 'Paused. Nothing more goes out.',
                )
              }
            >
              {paused ? 'Resume sending' : 'Pause sending'}
            </Button>
          )}
        </Panel>
      )}
    </>
  );
}

function sendingTitle({ paused, limitReached, sendsLeft, sendsTotal, nextInSeconds }: Delivery) {
  if (paused) return 'Sending is paused';
  if (limitReached) return 'Daily limit reached';
  const position = `Sending ${sendsTotal - sendsLeft + 1} of ${sendsTotal}`;
  return nextInSeconds ? `${position} · next in ~${nextInSeconds}s` : `${position}…`;
}

function sendingText({ paused, limitReached, sendsLeft }: Delivery) {
  if (paused) return sendsLeft ? `${emails(sendsLeft)} wait until you resume.` : undefined;
  if (limitReached) return `The other ${sendsLeft} go out tomorrow.`;
  return 'Emails go out one at a time, so they look like yours and stay out of spam.';
}

const AskAdmin = () => (
  <p className="text-muted-foreground text-sm">Your founder or an admin can do this.</p>
);

interface PanelProps {
  title: string;
  text?: string;
  note?: string;
  children?: React.ReactNode;
}

function Panel({ title, text, note, children }: PanelProps) {
  return (
    <section className="bg-soft mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg px-5 py-3.5">
      <div className="min-w-0">
        <h2 className="font-semibold tabular-nums">{title}</h2>
        {text && <p className="text-sm break-words">{text}</p>}
        {note && <p className="text-muted-foreground mt-1 text-sm">{note}</p>}
      </div>
      {children}
    </section>
  );
}
