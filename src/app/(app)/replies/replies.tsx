'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { EmptyCard } from '@/components/empty-card';
import { NativeSelect } from '@/components/native-select';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { useFailureToast } from '@/components/use-failure-toast';
import { REPLY_TAGS, TAG_LABEL, type ReplyTag } from '@/lib/replies';
import type { Replies as RepliesData } from '@/server/services/replies';
import { checkNow } from './actions';
import { LocalTime } from './local-time';
import { ReplyItem } from './reply-item';
import { TrackingCard } from './tracking-card';

const POLL_MS = 2500;

interface RepliesProps {
  data: RepliesData;
  tag?: ReplyTag;
  userId: string;
  isAdmin: boolean;
}

export function Replies({ data, tag, userId, isAdmin }: RepliesProps) {
  const router = useRouter();
  const showFailure = useFailureToast();
  const [starting, setStarting] = useState(false);
  const { cards, checking, checkedAt, error, page, pages, peopleEmailed, sender, total } = data;
  // Without a sender or a reader, the page explains what to do first.
  const working = sender?.status === 'connected' && data.tracking;
  const busy = starting || checking;

  useEffect(() => {
    if (!checking) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [checking, router]);

  async function check() {
    setStarting(true);
    const result = await checkNow().catch(() => null);
    setStarting(false);
    if (!result?.ok) showFailure(result);
  }

  const address = (nextTag: string | undefined, nextPage = 1) => {
    const params = new URLSearchParams();
    if (nextTag) params.set('tag', nextTag);
    if (nextPage > 1) params.set('page', String(nextPage));
    return params.size ? `/replies?${params}` : '/replies';
  };

  return (
    <>
      <PageHeader
        kicker="From your Gmail"
        title="Replies"
        subtitle="Everyone who wrote back, sorted so you know who to call first."
        action={
          working && (
            <Button onClick={check} disabled={busy}>
              {busy ? 'Checking…' : 'Check for replies'}
            </Button>
          )
        }
      />
      <div className="grid gap-5">
        {!working && (
          <TrackingCard
            sender={sender}
            tracking={data.tracking}
            isMine={sender?.userId === userId}
            isAdmin={isAdmin}
          />
        )}
        {working && (
          <p className="text-muted-foreground text-sm" role="status">
            {error ? (
              <span className="text-destructive">The last check stopped. {error}</span>
            ) : checkedAt ? (
              <>
                Checked <LocalTime value={checkedAt} /> · replies from the {peopleEmailed}{' '}
                {peopleEmailed === 1 ? 'person' : 'people'} you emailed
              </>
            ) : (
              'We check every 15 minutes.'
            )}
          </p>
        )}
        {total > 0 && (
          <label className="flex flex-wrap items-center gap-3 text-sm font-semibold">
            Show
            <NativeSelect
              value={tag ?? ''}
              onChange={(e) => router.push(address(e.target.value || undefined))}
              className="font-normal"
            >
              <option value="">All replies</option>
              {REPLY_TAGS.map((value) => (
                <option key={value} value={value}>
                  {TAG_LABEL[value]}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        {cards.map((card) => (
          <ReplyItem key={card.id} card={card} />
        ))}
        {total > 0 && !cards.length && (
          <EmptyCard title="Nothing here" text="No reply has this tag. Pick another one above." />
        )}
        {working && !total && (
          <EmptyCard
            title="No replies yet"
            text="FlareFlo looks for answers from the people you emailed, then sorts them: interested, not now, or not interested."
          />
        )}
        {pages > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-center gap-4 text-sm">
            {page > 1 && <Link href={address(tag, page - 1)}>Previous</Link>}
            <span className="text-muted-foreground">
              Page {page} of {pages}
            </span>
            {page < pages && <Link href={address(tag, page + 1)}>Next</Link>}
          </nav>
        )}
      </div>
    </>
  );
}
