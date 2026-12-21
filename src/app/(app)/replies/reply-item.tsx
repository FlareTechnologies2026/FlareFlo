'use client';

import { cn } from 'cn';
import { useTransition } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { NativeSelect } from '@/components/native-select';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useFailureToast } from '@/components/use-failure-toast';
import { REPLY_TAGS, TAG_LABEL, type ReplyCard, type ReplyTag } from '@/lib/replies';
import { saveReplyToZoho, setTag } from './actions';
import { LocalTime } from './local-time';

const TAG_LOOK: Partial<Record<ReplyTag, string>> = {
  interested: 'bg-red/10 text-red',
  referral: 'bg-warn/10 text-warn',
  'not now': 'bg-warn/10 text-warn',
};

export function ReplyItem({ card }: { card: ReplyCard }) {
  const confirm = useConfirm();
  const showFailure = useFailureToast();
  const [tagging, startTagging] = useTransition();
  const [saving, startSaving] = useTransition();

  async function changeTag(tag: ReplyTag) {
    if (tag === 'unsubscribe' && !card.blocked) {
      const ok = await confirm({
        title: `Stop writing to ${card.name}?`,
        text: 'We put their address on your do-not-contact list. You can take it off in Settings.',
        confirmLabel: 'Stop writing to them',
      });
      if (!ok) return;
    }
    startTagging(async () => {
      const result = await setTag(card.id, tag).catch(() => null);
      if (!result?.ok) showFailure(result);
    });
  }

  function save() {
    startSaving(async () => {
      const result = await saveReplyToZoho(card.id).catch(() => null);
      if (result?.ok) toast.success(`${card.name} is saved in Zoho CRM.`);
      else showFailure(result);
    });
  }

  return (
    <Card
      className="gap-3 px-5 py-5 shadow-none"
      role="article"
      aria-label={`Reply from ${card.name}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 break-words">
          <p>
            <b>{card.name}</b>
            {card.company && <span className="text-muted-foreground"> · {card.company}</span>}
          </p>
          <p className="text-muted-foreground text-sm">
            {card.name !== card.email && `${card.email} · `}
            <LocalTime value={card.receivedAt} />
          </p>
          {card.writtenTo && (
            <p className="text-muted-foreground text-sm">Answers your email to {card.writtenTo}.</p>
          )}
        </div>
        <NativeSelect
          aria-label={`Tag for ${card.name}`}
          value={card.tag ?? ''}
          disabled={tagging}
          onChange={(e) => changeTag(e.target.value as ReplyTag)}
          className={cn(
            'h-8 rounded-full text-xs font-semibold',
            (card.tag && TAG_LOOK[card.tag]) ?? 'bg-soft text-muted-foreground',
          )}
        >
          {!card.tag && <option value="">Not sorted yet</option>}
          {REPLY_TAGS.map((tag) => (
            <option key={tag} value={tag}>
              {TAG_LABEL[tag]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <p className="font-semibold break-words">{card.subject}</p>
      {card.snippet && <p className="text-muted-foreground break-words">{card.snippet}</p>}
      {card.blocked && (
        <p className="text-destructive text-sm font-medium">
          On your do-not-contact list. FlareFlo won&apos;t write to them again.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="outline" size="sm">
          <a href={card.viewUrl} target="_blank" rel="noopener noreferrer">
            Reply in Gmail
          </a>
        </Button>
        {card.inCrm ? (
          <Button asChild variant="outline" size="sm" className="text-ok">
            <a href={card.crmUrl} target="_blank" rel="noopener noreferrer">
              Saved in Zoho CRM
            </a>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled={saving} onClick={save}>
            {saving ? 'Saving…' : 'Save to Zoho CRM'}
          </Button>
        )}
      </div>
    </Card>
  );
}
