'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { EmptyCard } from '@/components/empty-card';
import { NativeSelect } from '@/components/native-select';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { FounderCard, FounderFilter } from '@/lib/network';
import type { FounderList } from '@/server/services/network';
import { AskDialog } from './ask-dialog';
import { Links } from './links';

interface FoundersProps {
  club: FounderList;
  filter: FounderFilter;
  myCategory: string;
  inviteLink: string;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0] ?? '')
    .join('')
    .toUpperCase();

export function Founders({ club, filter, myCategory, inviteLink }: FoundersProps) {
  const router = useRouter();
  const [navigating, start] = useTransition();
  const [q, setQ] = useState(filter.q);

  function show(change: Partial<FounderFilter>) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...filter, q, page: 1, ...change })) {
      if (value && value !== 1) params.set(key, String(value));
    }
    start(() => router.replace(`/network?${params}`, { scroll: false }));
  }

  if (!club.total) {
    return (
      <EmptyCard
        title="Nobody else has joined yet. Invite founders you know."
        text="They sign up with this link, then claim their own seat."
      >
        <div className="mt-2 flex w-full max-w-md gap-2">
          <Input readOnly aria-label="Invite link" value={inviteLink} className="min-w-0" />
          <Button
            variant="outline"
            onClick={() =>
              navigator.clipboard.writeText(inviteLink).then(
                () => toast.success('Link copied.'),
                () => toast.error("We couldn't copy it. Select the link and copy it yourself."),
              )
            }
          >
            Copy
          </Button>
        </div>
      </EmptyCard>
    );
  }

  return (
    <section aria-labelledby="founders-heading" className="grid min-w-0 gap-4">
      <h2 id="founders-heading" className="text-xl font-bold">
        Founders in the club <span className="tabular-nums">({club.total})</span>
      </h2>
      <form
        role="search"
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          show({});
        }}
      >
        <Input
          type="search"
          aria-label="Search founders"
          placeholder="Search by name, company or need"
          value={q}
          maxLength={80}
          onChange={(e) => setQ(e.target.value)}
          className="min-w-0 flex-1 basis-48"
        />
        <NativeSelect
          aria-label="City"
          className="max-w-full min-w-0"
          value={filter.city}
          onChange={(e) => show({ city: e.target.value })}
        >
          <option value="">All cities</option>
          {club.cities.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Category"
          className="max-w-full min-w-0"
          value={filter.category}
          onChange={(e) => show({ category: e.target.value })}
        >
          <option value="">All categories</option>
          {club.categories.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      {club.founders.length ? (
        <ul className="grid gap-4 sm:grid-cols-2" aria-busy={navigating}>
          {club.founders.map((founder) => (
            <li key={founder.id} className="min-w-0">
              <Founder founder={founder} topic={myCategory} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground py-6">
          No founder matches this. Try fewer words, or all cities.
        </p>
      )}
      {club.pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-end gap-3 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={filter.page <= 1}
            onClick={() => show({ page: filter.page - 1 })}
          >
            Previous
          </Button>
          <span className="tabular-nums">
            Page {filter.page} of {club.pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={filter.page >= club.pages}
            onClick={() => show({ page: filter.page + 1 })}
          >
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}

function Founder({ founder, topic }: { founder: FounderCard; topic: string }) {
  return (
    <Card className="h-full gap-4 px-5 py-5 break-words shadow-none">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="bg-ink text-background grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold"
        >
          {initials(founder.name)}
        </span>
        <div className="min-w-0">
          <h3 className="font-semibold">{founder.name}</h3>
          <p className="text-muted-foreground text-sm">{founder.company}</p>
        </div>
      </div>
      <p className="text-sm font-medium">
        {founder.category}, {founder.city}
      </p>
      <dl className="grid gap-2 text-sm">
        <div>
          <dt className="font-semibold">Helps with</dt>
          <dd>{founder.offer}</dd>
        </div>
        <div>
          <dt className="font-semibold">Looking for</dt>
          <dd>{founder.ask}</dd>
        </div>
      </dl>
      <div className="mt-auto">
        {founder.links ? (
          <Links links={founder.links} />
        ) : founder.intro === 'pending' ? (
          <p className="text-muted-foreground text-sm">You asked for a 1:1. Waiting for a reply.</p>
        ) : (
          <AskDialog founder={founder} topic={topic} />
        )}
      </div>
    </Card>
  );
}
