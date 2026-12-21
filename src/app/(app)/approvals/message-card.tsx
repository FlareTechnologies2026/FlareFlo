'use client';

import { cn } from 'cn';
import { LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { Field } from '@/components/field';
import { FitChip } from '@/components/fit-chip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SAVE_STATUS_TEXT, useAutosave } from '@/components/use-autosave';
import { useFailureToast } from '@/components/use-failure-toast';
import { NOTE_LIMIT, recipient, type Draft, type OnApprove, type QueueCard } from '@/lib/queue';
import { approveMessage, findEmail, saveDraft, skipMessage } from './actions';
import { followDelivery } from './follow-delivery';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

/** Apollo gives no LinkedIn link until the email is found. Until then, offer a search. */
const linkedinSearch = ({ name, company }: QueueCard) =>
  `https://www.linkedin.com/search/results/people/?${new URLSearchParams({
    keywords: `${name.split(' ')[0]} ${company}`.trim(),
  })}`;

interface MessageCardProps {
  card: QueueCard;
  onApprove: OnApprove;
  /** True when the email reaches Gmail within seconds, so it's worth waiting for. */
  quick: boolean;
  /** Members can write, edit and skip, but not approve. */
  canApprove: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
}

export function MessageCard({
  card,
  onApprove,
  quick,
  canApprove,
  selected,
  onSelect,
}: MessageCardProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const showFailure = useFailureToast();
  const { id, kind, name } = card;
  const save = useCallback((patch: Partial<Draft>) => saveDraft(id, patch), [id]);
  const { status, queue, drop, flush } = useAutosave<Draft>(save);
  const [draft, setDraft] = useState<Draft>({
    linkedinNote: card.linkedinNote,
    subject: card.subject,
    body: card.body,
    to: card.to,
  });
  const [toError, setToError] = useState('');
  const [busy, setBusy] = useState<'approve' | 'skip' | 'email' | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const validTo = recipient.safeParse(draft.to);
  const noteLength = draft.linkedinNote.length;

  function change(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }));
    queue(patch);
  }

  function changeTo(to: string) {
    setToError('');
    if (recipient.safeParse(to).success) {
      change({ to });
    } else {
      drop('to'); // half-typed: don't save it yet
      setDraft((current) => ({ ...current, to }));
    }
  }

  async function copyNote() {
    try {
      await navigator.clipboard.writeText(draft.linkedinNote);
      toast.success('Copied. Paste it into your LinkedIn invite.');
    } catch {
      noteRef.current?.select();
      toast.info('Selected. Press Ctrl+C or Cmd+C to copy.');
    }
  }

  async function lookUpEmail() {
    const ok = await confirm({
      title: `Find ${name}'s email?`,
      text: "This uses 1 Apollo credit. No charge if Apollo can't find anything about them.",
      confirmLabel: 'Find email',
    });
    if (!ok) return;
    setBusy('email');
    await flush();
    const result = await findEmail(id).catch(() => null);
    setBusy(null);
    router.refresh();
    if (!result?.ok) return showFailure(result);
    const { email } = result.data;
    if (!email) {
      toast.info(
        kind === 'customer'
          ? 'Apollo has no email for this person. You can still use the LinkedIn note.'
          : 'Apollo has no email for this person. You can type one if you know it.',
      );
      return;
    }
    setToError('');
    setDraft((current) => ({ ...current, to: email }));
    toast.success(`Found ${email}`);
  }

  async function approve() {
    if (!validTo.success) {
      setToError('Enter a valid email address.');
      document.getElementById(`to-${id}`)?.focus();
      return;
    }
    setBusy('approve');
    // What gets approved must be what is on the screen.
    if (!(await flush())) {
      setBusy(null);
      toast.error("We couldn't save your changes, so nothing was approved. Try again.");
      router.refresh();
      return;
    }
    const result = await approveMessage(id, onApprove).catch(() => null);
    if (!result?.ok) {
      setBusy(null);
      showFailure(result);
    } else if (result.data.status === 'approved_linkedin') {
      toast.success('Approved. Copy the LinkedIn note to send it.');
    } else if (result.data.held) {
      toast.success('Approved. It waits here until Gmail is connected. Nothing was sent.');
    } else if (quick) {
      void followDelivery(id, name, () => router.refresh());
    } else {
      toast.success('Approved. It goes out in its turn. See the top of this page.');
    }
    router.refresh();
  }

  async function skip() {
    setBusy('skip');
    await flush();
    const result = await skipMessage(id).catch(() => null);
    if (!result?.ok) {
      setBusy(null);
      showFailure(result);
    } else {
      toast.success(`Skipped ${name}.`);
    }
    router.refresh();
  }

  const needsEmail = kind === 'investor' && !draft.to.trim();
  const approveLabel = needsEmail
    ? 'Add an email to approve'
    : !draft.to.trim()
      ? 'Approve (LinkedIn only)'
      : onApprove === 'send'
        ? 'Approve and send'
        : 'Approve and save to Gmail';

  return (
    <Card role="article" aria-label={`Message to ${name}`} className="gap-5 p-5 shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {canApprove && !card.example && (
            <Checkbox
              aria-label={`Select message to ${name}`}
              checked={selected}
              onCheckedChange={(on) => onSelect(on === true)}
            />
          )}
          <span
            aria-hidden="true"
            className="bg-soft grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold"
          >
            {initials(name)}
          </span>
          <div className="min-w-0">
            <h3 className="font-semibold">{name}</h3>
            <p className="text-muted-foreground text-sm">
              {[card.title, card.company].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          {card.example && <Badge variant="secondary">Example</Badge>}
          {card.fit && <FitChip fit={card.fit} />}
          <Badge variant="outline">{kind === 'investor' ? 'Investor' : 'Customer'}</Badge>
        </div>
      </div>
      {card.why && <p className="text-muted-foreground text-sm">Why: {card.why}</p>}

      {kind === 'customer' && (
        <div className="grid gap-2">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <label htmlFor={`note-${id}`} className="font-semibold">
              LinkedIn note
            </label>
            <span
              className={cn(
                'tabular-nums',
                noteLength > NOTE_LIMIT ? 'text-red font-semibold' : 'text-muted-foreground',
              )}
            >
              {noteLength}/{NOTE_LIMIT}
            </span>
          </div>
          <Textarea
            ref={noteRef}
            id={`note-${id}`}
            rows={3}
            maxLength={2000}
            value={draft.linkedinNote}
            onChange={(e) => change({ linkedinNote: e.target.value })}
          />
          <div className="flex flex-wrap items-center gap-4">
            <Button variant="outline" size="sm" onClick={copyNote}>
              Copy note
            </Button>
            <a
              href={card.linkedinUrl || linkedinSearch(card)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-medium underline underline-offset-4"
            >
              {card.linkedinUrl ? 'Open their LinkedIn' : 'Find them on LinkedIn'}
            </a>
          </div>
        </div>
      )}

      <div className="grid gap-4">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <Field id={`to-${id}`} label="Email to" error={toError}>
              <Input
                type="email"
                autoComplete="off"
                placeholder="name@company.com"
                value={draft.to}
                disabled={busy === 'email'}
                onChange={(e) => changeTo(e.target.value)}
                onBlur={() => setToError(validTo.success ? '' : 'Enter a valid email address.')}
              />
            </Field>
          </div>
          {!card.example &&
            !draft.to &&
            (card.emailNotFound ? (
              <p className="text-muted-foreground text-sm sm:mt-9">
                Apollo has no email for this person.
              </p>
            ) : (
              <Button
                variant="outline"
                className="sm:mt-7"
                disabled={busy !== null}
                onClick={lookUpEmail}
              >
                {busy === 'email' && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                Find their email (1 Apollo credit)
              </Button>
            ))}
        </div>
        <Field id={`subject-${id}`} label="Subject">
          <Input
            maxLength={200}
            value={draft.subject}
            onChange={(e) => change({ subject: e.target.value })}
          />
        </Field>
        <div className="grid gap-2">
          <label htmlFor={`body-${id}`} className="text-sm font-semibold">
            Email
          </label>
          <Textarea
            id={`body-${id}`}
            rows={9}
            maxLength={10_000}
            value={draft.body}
            onChange={(e) => change({ body: e.target.value })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <p
          role="status"
          className={cn('text-sm', status === 'failed' ? 'text-red' : 'text-muted-foreground')}
        >
          {SAVE_STATUS_TEXT[status]}
        </p>
        <Button variant="outline" onClick={skip} disabled={busy !== null}>
          Skip
        </Button>
        {card.example ? (
          <p className="text-muted-foreground text-sm">
            This is an example. It can&apos;t be sent.
          </p>
        ) : canApprove ? (
          <Button onClick={approve} disabled={busy !== null || needsEmail}>
            {busy === 'approve' && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            {approveLabel}
          </Button>
        ) : (
          <p className="text-muted-foreground text-sm">Your founder or an admin approves this.</p>
        )}
      </div>
    </Card>
  );
}
