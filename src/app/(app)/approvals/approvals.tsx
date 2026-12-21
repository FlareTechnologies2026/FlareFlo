'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { EmptyCard } from '@/components/empty-card';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useFailureToast } from '@/components/use-failure-toast';
import {
  KINDS,
  MODE_LABEL,
  REVIEW_MODES,
  type Kind,
  type OnApprove,
  type ReviewMode,
} from '@/lib/queue';
import type { ActionResult } from '@/server/action-result';
import type { Delivery } from '@/server/services/delivery';
import type { Queue } from '@/server/services/queue';
import { approveSelected, approveTheRest, changeReviewMode } from './actions';
import { DeliveryPanel } from './delivery-panel';
import { DoneItem } from './done-item';
import { MessageCard } from './message-card';

const KIND_LABEL: Record<Kind, string> = { customer: 'Customers', investor: 'Investors' };
const messages = (n: number) => `${n} ${n === 1 ? 'message' : 'messages'}`;

/** Nothing ahead of it, so the next email goes out within seconds. */
const isQuiet = ({ sendsLeft, nextInSeconds, paused, limitReached }: Delivery) =>
  !sendsLeft && !nextInSeconds && !paused && !limitReached;

interface ApprovalsProps {
  queue: Queue;
  delivery: Delivery;
  userId: string;
  showDone: boolean;
  justWritten: boolean;
  isAdmin: boolean;
  /** What approving does now: send right away, or save a Gmail draft. */
  onApprove: OnApprove;
}

export function Approvals({
  queue,
  delivery,
  userId,
  showDone,
  justWritten,
  isAdmin,
  onApprove,
}: ApprovalsProps) {
  const sending = onApprove === 'send';
  const router = useRouter();
  const confirm = useConfirm();
  const showFailure = useFailureToast();
  const { kind, mode, leftToReview, waitingCounts, withEmail, cards, done, doneCount } = queue;
  const waiting = waitingCounts[kind];
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Messages that were handled meanwhile no longer count.
  const selected = cards.filter((card) => ticked.has(card.id)).map((card) => card.id);

  const address = (change: { page?: number; done?: boolean }) => {
    const params = new URLSearchParams({ kind });
    if ((change.page ?? queue.page) > 1) params.set('page', String(change.page ?? queue.page));
    if (change.done ?? showDone) params.set('done', '1');
    return `/approvals?${params}`;
  };

  const finishBulk = useCallback(
    (result: ActionResult<{ approved: number; left: number }> | null) => {
      if (!result?.ok) {
        showFailure(result);
      } else {
        const { approved, left } = result.data;
        const text = `${approved} of ${approved + left} approved.`;
        if (left) toast.error(`${text} The others are still here. Open one to see why.`);
        else toast.success(text);
      }
      router.refresh();
    },
    [router, showFailure],
  );

  const approveRest = useCallback(async () => {
    const count = `${withEmail} ${withEmail === 1 ? 'email' : 'emails'}`;
    const ok = await confirm(
      mode === 'auto'
        ? {
            title: `Skip review is on. ${sending ? `Send ${count} now?` : `Save ${withEmail} ${withEmail === 1 ? 'draft' : 'drafts'}?`}`,
            text: 'This approves every waiting message that has an email address. The others wait for their LinkedIn note.',
            confirmLabel: 'Approve all',
          }
        : {
            title: `Approve the other ${count}?`,
            text: `${sending ? 'They go out from your Gmail, one every 20 to 60 seconds.' : 'They are saved to your Gmail drafts.'} You won't see each one first.`,
            confirmLabel: 'Approve all',
          },
    );
    if (!ok) return;
    setBusy(true);
    finishBulk(await approveTheRest(kind, withEmail, onApprove).catch(() => null));
    setBusy(false);
  }, [confirm, finishBulk, kind, mode, onApprove, sending, withEmail]);

  // "Skip review" asks once, when the founder arrives from a finished writing job.
  const asked = useRef(false);
  useEffect(() => {
    if (!justWritten || asked.current) return;
    asked.current = true;
    router.replace(`/approvals?kind=${kind}`);
    router.refresh(); // the menu's waiting count
    if (mode === 'auto' && isAdmin && withEmail) queueMicrotask(approveRest);
  }, [justWritten, kind, mode, isAdmin, withEmail, approveRest, router]);

  async function approveTicked() {
    const ok = await confirm({
      title: `Approve ${messages(selected.length)}?`,
      text: `${sending ? 'Emails go out from your Gmail, one every 20 to 60 seconds.' : 'Emails are saved to your Gmail drafts.'} Messages without an email address are approved for LinkedIn only.`,
      confirmLabel: 'Approve',
    });
    if (!ok) return;
    setBusy(true);
    finishBulk(await approveSelected(kind, selected, onApprove).catch(() => null));
    setTicked(new Set());
    setBusy(false);
  }

  async function setMode(next: ReviewMode) {
    setBusy(true);
    const result = await changeReviewMode(kind, next).catch(() => null);
    setBusy(false);
    if (!result?.ok) showFailure(result);
    router.refresh();
  }

  function tick(id: string, on: boolean) {
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <>
      <nav aria-label="Kind of message" className="mb-5 flex gap-5 border-b">
        {KINDS.map((k) => (
          <Link
            key={k}
            href={`/approvals?kind=${k}`}
            aria-current={k === kind ? 'true' : undefined}
            className={cn(
              '-mb-px border-b-2 pb-2.5 font-semibold tabular-nums',
              k === kind ? 'border-red' : 'text-muted-foreground border-transparent',
            )}
          >
            {KIND_LABEL[k]} · {waitingCounts[k]}
          </Link>
        ))}
      </nav>

      <DeliveryPanel delivery={delivery} onApprove={onApprove} isAdmin={isAdmin} userId={userId} />

      <Card className="mb-4 flex-row flex-wrap items-center justify-between gap-4 p-5 shadow-none">
        <div>
          <h2 id="mode-label" className="font-semibold">
            How much do you want to review?
          </h2>
          <p className="text-muted-foreground text-sm">
            {isAdmin
              ? 'Only the founder or an admin can change this.'
              : 'Set by your founder or admin.'}
            {kind === 'investor' && ' We recommend reviewing every investor email.'}
          </p>
        </div>
        <fieldset
          aria-labelledby="mode-label"
          disabled={!isAdmin || busy}
          className="bg-soft flex max-w-full flex-col rounded-md p-1 sm:flex-row"
        >
          {REVIEW_MODES.map((value) => (
            <label
              key={value}
              className={cn(
                'has-focus-visible:ring-ring/50 rounded-sm px-3 py-1.5 text-sm font-medium has-focus-visible:ring-[3px]',
                value === mode ? 'bg-ink text-background' : 'text-muted-foreground',
                isAdmin && 'cursor-pointer',
              )}
            >
              <input
                type="radio"
                name="review-mode"
                className="sr-only"
                checked={value === mode}
                onChange={() => setMode(value)}
              />
              {MODE_LABEL[value]}
            </label>
          ))}
        </fieldset>
      </Card>

      {isAdmin && waiting > 0 && mode !== 'review' && (
        <div className="bg-soft mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg px-5 py-3.5">
          <p>
            {mode === 'auto' ? (
              <>
                <b>Skip review is on.</b>{' '}
                {withEmail
                  ? `${messages(withEmail)} with an email ${withEmail === 1 ? 'is' : 'are'} ready.`
                  : 'Nobody here has an email address yet.'}
              </>
            ) : leftToReview ? (
              `Approve ${leftToReview} more by hand. After that you can handle the rest in one go.`
            ) : withEmail ? (
              <>
                <b>You&apos;ve approved 10.</b> Handle the other {withEmail} with an email in one
                go.
              </>
            ) : (
              <>
                <b>You&apos;ve approved 10.</b> The others need an email address first.
              </>
            )}
          </p>
          {withEmail > 0 && (mode === 'auto' || !leftToReview) && (
            <Button size="sm" onClick={approveRest} disabled={busy}>
              Approve all {withEmail}
            </Button>
          )}
        </div>
      )}

      {waiting > 0 ? (
        <>
          {isAdmin && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div className="flex items-center gap-4">
                <span className="text-muted-foreground tabular-nums">
                  {selected.length} selected
                </span>
                <Button
                  variant="link"
                  className="text-ink h-auto p-0"
                  onClick={() =>
                    setTicked(
                      new Set(selected.length === cards.length ? [] : cards.map((c) => c.id)),
                    )
                  }
                >
                  {selected.length === cards.length ? 'Clear' : 'Select all on this page'}
                </Button>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={!selected.length || busy}
                onClick={approveTicked}
              >
                Approve selected
              </Button>
            </div>
          )}
          <div className="grid gap-4">
            {cards.map((card) => (
              <MessageCard
                key={card.id}
                card={card}
                onApprove={onApprove}
                quick={!sending || isQuiet(delivery)}
                canApprove={isAdmin}
                selected={ticked.has(card.id)}
                onSelect={(on) => tick(card.id, on)}
              />
            ))}
          </div>
          {queue.pages > 1 && (
            <nav aria-label="Pages" className="mt-4 flex items-center justify-end gap-4 text-sm">
              {queue.page > 1 && (
                <Link className="underline" href={address({ page: queue.page - 1 })}>
                  Previous
                </Link>
              )}
              <span className="tabular-nums">
                Page {queue.page} of {queue.pages}
              </span>
              {queue.page < queue.pages && (
                <Link className="underline" href={address({ page: queue.page + 1 })}>
                  Next
                </Link>
              )}
            </nav>
          )}
        </>
      ) : (
        <EmptyCard
          title="Nothing waiting"
          text={
            kind === 'investor'
              ? 'Find investors, select the ones you like, and FlareFlo writes a personal email to each.'
              : 'Find buyers, select the ones you like, and FlareFlo writes the messages.'
          }
        >
          <Button asChild>
            <Link href={kind === 'investor' ? '/investors' : '/leads'}>
              {kind === 'investor' ? 'Find investors' : 'Find buyers'}
            </Link>
          </Button>
        </EmptyCard>
      )}

      {doneCount > 0 && (
        <section aria-label="Done" className="mt-6">
          <Link
            href={address({ done: !showDone })}
            scroll={false}
            className="font-medium underline underline-offset-4"
          >
            {showDone ? 'Hide' : 'Show'} done ({doneCount})
          </Link>
          {showDone && (
            <ul className="mt-3 divide-y border-y">
              {done.map((item) => (
                <DoneItem key={item.id} item={item} onApprove={onApprove} isAdmin={isAdmin} />
              ))}
              {doneCount > done.length && (
                <li className="text-muted-foreground py-2.5 text-sm">
                  Showing the last {done.length}.
                </li>
              )}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
