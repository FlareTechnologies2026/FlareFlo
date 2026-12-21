'use client';

import { LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { FitChip } from '@/components/fit-chip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFailureToast } from '@/components/use-failure-toast';
import { useFollowBatch } from '@/components/use-follow-batch';
import { STATUS_LABEL } from '@/lib/leads';
import type { LeadList } from '@/server/services/leads';
import type { BatchProgress } from '@/server/services/writing';
import { rateInvestors, writeInvestorEmails } from './actions';

interface InvestorTableProps {
  list: LeadList;
  batch: BatchProgress | null;
  saveFirst: () => Promise<boolean>;
  canWrite: () => boolean;
}

export function InvestorTable({ list, batch, saveFirst, canWrite }: InvestorTableProps) {
  const router = useRouter();
  const showFailure = useFailureToast();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<'rating' | 'writing' | null>(null);
  const { rows, total, page, pages, scoring } = list;
  const { writing, follow } = useFollowBatch(batch, scoring, 'investor');

  async function write() {
    if (!canWrite()) return;
    setBusy('writing');
    const result = (await saveFirst())
      ? await writeInvestorEmails([...selected]).catch(() => null)
      : undefined;
    setBusy(null);
    if (result === undefined) return;
    if (!result?.ok) return showFailure(result);
    follow(result.data.batchId);
    setSelected(new Set());
    if (result.data.skipped) {
      toast.info(
        `Left out ${result.data.skipped} who already have an email or are on your do-not-contact list.`,
      );
    }
    router.refresh();
  }

  async function rate() {
    setBusy('rating');
    const result = (await saveFirst())
      ? await rateInvestors([...selected]).catch(() => null)
      : undefined;
    setBusy(null);
    if (result === undefined) return;
    if (!result?.ok) return showFailure(result);
    if (result.data) router.refresh();
    else toast.info('Everyone is rated. Select investors to check them again.');
  }

  function toggle(ids: string[], on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  const pageIds = rows.map((row) => row.id);
  const here = pageIds.filter((id) => selected.has(id)).length;
  const goTo = (n: number) => router.replace(`/investors?page=${n}`, { scroll: false });

  return (
    <section aria-labelledby="investors-heading" className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="investors-heading" className="text-xl font-bold tabular-nums">
          {total.toLocaleString('en-US')} {total === 1 ? 'investor' : 'investors'}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="text-muted-foreground mr-2 text-sm tabular-nums">
            {selected.size} selected
          </span>
          <Button variant="outline" size="sm" onClick={rate} disabled={busy !== null}>
            {busy === 'rating' && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            Check fit again
          </Button>
          <Button size="sm" onClick={write} disabled={!selected.size || writing || busy !== null}>
            {(writing || busy === 'writing') && (
              <LoaderCircle aria-hidden="true" className="animate-spin" />
            )}
            {writing && batch
              ? `Writing… ${batch.written} of ${batch.total}`
              : `Write emails for ${selected.size} selected`}
          </Button>
        </div>
      </div>
      <div className="rounded-lg border">
        <Table className="min-w-[820px]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 pl-3">
                <Checkbox
                  aria-label="Select everyone on this page"
                  checked={here > 0 && (here === rows.length || 'indeterminate')}
                  onCheckedChange={(on) => toggle(pageIds, on === true)}
                />
              </TableHead>
              <TableHead>Investor</TableHead>
              <TableHead>Firm</TableHead>
              <TableHead>Fit</TableHead>
              <TableHead>Why they fit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} data-state={selected.has(row.id) ? 'selected' : undefined}>
                <TableCell className="pl-3">
                  <Checkbox
                    aria-label={`Select ${row.name}`}
                    checked={selected.has(row.id)}
                    onCheckedChange={(on) => toggle([row.id], on === true)}
                  />
                </TableCell>
                <TableCell className="max-w-56 whitespace-normal">
                  <p className="font-semibold">{row.name}</p>
                  <p className="text-muted-foreground">{row.title}</p>
                  {row.status !== 'new' && (
                    <Badge variant="secondary" className="mt-1">
                      {STATUS_LABEL[row.status]}
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="max-w-48 whitespace-normal">
                  <p>{row.company}</p>
                  <p className="text-muted-foreground">{row.location}</p>
                </TableCell>
                <TableCell>{row.score ? <FitChip fit={row.score} /> : '—'}</TableCell>
                <TableCell className="max-w-80 whitespace-normal">
                  {row.scoring ? (
                    <span className="text-muted-foreground">Checking fit…</span>
                  ) : row.scoreFailed ? (
                    <span className="text-muted-foreground">
                      {row.why} Claude couldn&apos;t rate this one. Press Check fit again.
                    </span>
                  ) : (
                    row.why || <span className="text-muted-foreground">Not rated yet</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {pages > 1 && (
        <nav aria-label="Pages" className="mt-3 flex items-center justify-end gap-3 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => goTo(page - 1)}>
            Previous
          </Button>
          <span className="tabular-nums">
            Page {page} of {pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => goTo(page + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}
