'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { BlockedEntry } from '@/lib/do-not-contact';
import type { BlockedList } from '@/server/services/do-not-contact';
import { blockContacts, searchBlocked, unblockContact } from './actions';

/** People and companies FlareFlo must never write to. */
export function DoNotContact({ initial }: { initial: BlockedList }) {
  const confirm = useConfirm();
  const [list, setList] = useState(initial);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  async function search(term: string) {
    const result = await searchBlocked(term);
    if (result.ok) setList(result.data);
    else toast.error(result.message);
  }

  function add(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await blockContacts(text);
      setError(result.ok ? '' : result.message);
      if (!result.ok) return;
      const { added, already, unreadable } = result.data;
      toast.success(
        [
          `Added ${added}.`,
          already && `${already} already on the list.`,
          unreadable && `We couldn't read ${unreadable} ${unreadable === 1 ? 'line' : 'lines'}.`,
        ]
          .filter(Boolean)
          .join(' '),
      );
      setText('');
      setQ('');
      await search('');
    });
  }

  async function remove(entry: BlockedEntry) {
    const ok = await confirm({
      title: `Allow ${entry.value} again?`,
      text: entry.reason.startsWith('Replied')
        ? 'They asked you to stop. Writing to them again can break anti-spam law.'
        : 'FlareFlo can write to them again after this.',
      confirmLabel: 'Remove from the list',
    });
    if (!ok) return;
    startTransition(async () => {
      const result = await unblockContact(entry.id);
      if (!result.ok) toast.error(result.message);
      await search(q);
    });
  }

  return (
    <Card id="do-not-contact" className="scroll-mt-20 shadow-none">
      <CardHeader>
        <CardTitle>
          <h2>Do not contact</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <form onSubmit={add} className="grid gap-3">
          <Field
            id="blocklist"
            label="Never write to"
            hint="Paste email addresses, whole companies such as acme.com, or a CSV. One per line."
            error={error}
          >
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Button type="submit" disabled={pending || !text.trim()} className="justify-self-start">
            {pending ? 'Working…' : 'Add to the list'}
          </Button>
        </form>
        {(list.total > 0 || q) && (
          <div className="grid gap-3">
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                startTransition(() => search(q));
              }}
            >
              <Input
                type="search"
                aria-label="Find on the list"
                placeholder="Find an address or company"
                maxLength={254}
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <Button variant="outline" disabled={pending}>
                Find
              </Button>
            </form>
            <ul aria-label="Do not contact" className="max-h-80 divide-y overflow-y-auto border-y">
              {list.entries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="min-w-0 break-all">
                    {entry.value}{' '}
                    <span className="text-muted-foreground break-normal">{entry.reason}</span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    aria-label={`Remove ${entry.value}`}
                    onClick={() => remove(entry)}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground text-sm">
              {list.total > list.entries.length
                ? `Showing the newest ${list.entries.length} of ${list.total.toLocaleString('en-US')}.`
                : `${list.total} on the list.`}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
