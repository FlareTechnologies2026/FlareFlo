'use client';

import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { EmptyCard } from '@/components/empty-card';
import { FitChip } from '@/components/fit-chip';
import { NativeSelect } from '@/components/native-select';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFailureToast } from '@/components/use-failure-toast';
import { FITS, LEAD_STATUSES, STATUS_LABEL, type LeadFilter, type LeadRow } from '@/lib/leads';
import type { LeadList } from '@/server/services/leads';
import type { BatchProgress } from '@/server/services/writing';
import { findBuyers, getHotAndWarm, rescoreLeads, writeMessages } from './actions';
import { AddLead } from './add-lead';

const POLL_MS = 3000;
const SEARCH_DELAY_MS = 400;

interface LeadsProps {
  list: LeadList;
  filter: LeadFilter;
  chips: string[];
  batch: BatchProgress | null;
}

export function Leads({ list, filter, chips, batch }: LeadsProps) {
  const router = useRouter();
  const showFailure = useFailureToast();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<'finding' | 'scoring' | 'writing' | null>(null);
  const [navigating, startNavigation] = useTransition();
  const { rows, total, found, page, pages, scoring } = list;

  const writing = batch?.status === 'running';
  const following = useRef<string>(undefined);

  useEffect(() => {
    if (!scoring && !writing) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [scoring, writing, router]);

  // Goes to the messages once the job this page was following is finished.
  useEffect(() => {
    if (!batch) return;
    if (batch.status === 'running') {
      following.current = batch.id;
      return;
    }
    if (following.current !== batch.id) return;
    following.current = undefined;
    const { written, total: asked, error } = batch;
    if (error) toast.error(error);
    if (!written) {
      if (!error) toast.error("Claude couldn't write these messages. Try again.");
      return;
    }
    const missed = asked - written;
    toast.success(
      `${written} ${written === 1 ? 'message' : 'messages'} written, waiting for your OK.` +
        (missed ? ` ${missed} could not be written. Select them and try again.` : ''),
    );
    router.push(`/approvals?batch=${batch.id}`);
  }, [batch, router]);

  function show(change: Partial<LeadFilter>) {
    const next = { ...filter, page: 1, ...change };
    const params = new URLSearchParams();
    if (next.fit) params.set('fit', next.fit);
    if (next.status) params.set('status', next.status);
    if (next.q) params.set('q', next.q);
    if (next.page > 1) params.set('page', String(next.page));
    startNavigation(() => router.replace(`/leads?${params}`, { scroll: false }));
  }

  async function find() {
    setBusy('finding');
    const result = await findBuyers().catch(() => null);
    setBusy(null);
    router.refresh();
    if (!result?.ok) {
      showFailure(result);
    } else if (result.data.added) {
      const { added } = result.data;
      toast.success(`Found ${added} new ${added === 1 ? 'person' : 'people'}. Scoring them now…`);
    } else {
      toast.info('No new matches. Try more titles, places or company sizes.');
    }
  }

  async function rescore() {
    setBusy('scoring');
    const result = await rescoreLeads([...selected]).catch(() => null);
    setBusy(null);
    if (!result?.ok) {
      showFailure(result);
    } else if (result.data) {
      toast.success(`Scoring ${result.data} ${result.data === 1 ? 'person' : 'people'}…`);
      router.refresh();
    } else {
      toast.info('Everyone has a score. Select people to score them again.');
    }
  }

  async function write() {
    setBusy('writing');
    const result = await writeMessages([...selected]).catch(() => null);
    setBusy(null);
    if (!result?.ok) return showFailure(result);
    following.current = result.data.batchId;
    setSelected(new Set());
    if (result.data.skipped) {
      toast.info(
        `Left out ${result.data.skipped} who already have a message or are on your do-not-contact list.`,
      );
    }
    router.refresh();
  }

  async function selectHotAndWarm() {
    const result = await getHotAndWarm(filter).catch(() => null);
    if (!result?.ok) return showFailure(result);
    setSelected(new Set(result.data));
    if (!result.data.length) toast.info('No new hot or warm people here.');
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
  const selectedHere = pageIds.filter((id) => selected.has(id)).length;

  const findButton = (
    <Button onClick={find} disabled={busy !== null}>
      {busy === 'finding' && <LoaderCircle aria-hidden="true" className="animate-spin" />}
      {busy === 'finding' ? 'Searching…' : total ? 'Find more buyers' : 'Find buyers now'}
    </Button>
  );

  return (
    <>
      <PageHeader
        kicker="Step 2 · Get customers"
        title="Find buyers"
        subtitle="People who match your ideal customer, scored and explained in plain words."
        action={
          <div className="flex flex-wrap gap-2">
            <AddLead onAdded={() => router.refresh()} />
            {total > 0 && findButton}
          </div>
        }
      />
      <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Searching for:</span>
        {chips.length ? (
          chips.map((chip, i) => (
            <Badge key={i} variant="secondary" className="max-w-full">
              <span className="truncate">{chip}</span>
            </Badge>
          ))
        ) : (
          <span>nothing yet</span>
        )}
        <Link href="/ideal-customer" className="font-medium underline underline-offset-4">
          Change
        </Link>
      </div>

      {total === 0 ? (
        <EmptyCard
          title="No buyers yet"
          text='Press "Find buyers now". FlareFlo searches Apollo for people who match your answers, then Claude scores each one.'
        >
          {findButton}
        </EmptyCard>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <SearchBox value={filter.q} onSearch={(q) => show({ q })} />
            <NativeSelect
              aria-label="Fit"
              value={filter.fit ?? ''}
              onChange={(e) => show({ fit: FITS.find((fit) => fit === e.target.value) })}
            >
              <option value="">All fits</option>
              <option value="hot">Hot</option>
              <option value="warm">Warm</option>
              <option value="cold">Cold</option>
            </NativeSelect>
            <NativeSelect
              aria-label="Status"
              value={filter.status ?? ''}
              onChange={(e) => show({ status: LEAD_STATUSES.find((s) => s === e.target.value) })}
            >
              <option value="">All statuses</option>
              {LEAD_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABEL[status]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span role="status" className="text-muted-foreground tabular-nums">
                {found.toLocaleString('en-US')} {found === 1 ? 'person' : 'people'} ·{' '}
                {selected.size} selected
              </span>
              <Button variant="link" className="text-ink h-auto p-0" onClick={selectHotAndWarm}>
                Select hot and warm
              </Button>
              {selected.size > 0 && (
                <Button
                  variant="link"
                  className="text-ink h-auto p-0"
                  onClick={() => setSelected(new Set())}
                >
                  Clear
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={rescore} disabled={busy !== null}>
                {busy === 'scoring' && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                Re-score
              </Button>
              <Button
                size="sm"
                onClick={write}
                disabled={!selected.size || writing || busy !== null}
              >
                {(writing || busy === 'writing') && (
                  <LoaderCircle aria-hidden="true" className="animate-spin" />
                )}
                {writing
                  ? `Writing… ${batch.written} of ${batch.total}`
                  : `Write messages for ${selected.size} selected`}
              </Button>
            </div>
          </div>

          <div className="rounded-lg border" aria-busy={navigating}>
            <Table className="min-w-[820px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 pl-3">
                    <Checkbox
                      aria-label="Select everyone on this page"
                      checked={
                        selectedHere > 0 && (selectedHere === rows.length || 'indeterminate')
                      }
                      onCheckedChange={(on) => toggle(pageIds, on === true)}
                    />
                  </TableHead>
                  <TableHead>Person</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead>Fit</TableHead>
                  <TableHead>Why they fit</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((lead) => (
                  <Row
                    key={lead.id}
                    lead={lead}
                    selected={selected.has(lead.id)}
                    onSelect={(on) => toggle([lead.id], on)}
                  />
                ))}
                {!rows.length && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-muted-foreground py-10 text-center">
                      Nobody matches these filters.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          {pages > 1 && (
            <nav aria-label="Pages" className="mt-3 flex items-center justify-end gap-3 text-sm">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || navigating}
                onClick={() => show({ page: page - 1 })}
              >
                Previous
              </Button>
              <span className="tabular-nums">
                Page {page} of {pages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages || navigating}
                onClick={() => show({ page: page + 1 })}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
      <p className="text-muted-foreground mt-4 text-sm">
        Search uses your Apollo account. Finding someone&apos;s email costs 1 Apollo credit, and
        FlareFlo always asks first.
      </p>
    </>
  );
}

function SearchBox({ value, onSearch }: { value: string; onSearch: (q: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => {
    if (text.trim() === value) return;
    const timer = setTimeout(() => onSearch(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  });
  return (
    <Input
      type="search"
      aria-label="Search by name or company"
      placeholder="Search by name or company"
      maxLength={100}
      value={text}
      onChange={(e) => setText(e.target.value)}
      className="w-full sm:w-64"
    />
  );
}

interface RowProps {
  lead: LeadRow;
  selected: boolean;
  onSelect: (on: boolean) => void;
}

function Row({ lead, selected, onSelect }: RowProps) {
  return (
    <TableRow data-state={selected ? 'selected' : undefined}>
      <TableCell className="pl-3">
        <Checkbox
          aria-label={`Select ${lead.name}`}
          checked={selected}
          onCheckedChange={(on) => onSelect(on === true)}
        />
      </TableCell>
      <TableCell className="max-w-56 whitespace-normal">
        <p className="font-semibold">{lead.name}</p>
        <p className="text-muted-foreground">{lead.title}</p>
      </TableCell>
      <TableCell className="max-w-48 whitespace-normal">
        <p>{lead.company}</p>
        <p className="text-muted-foreground">{lead.location}</p>
      </TableCell>
      <TableCell>{lead.score ? <FitChip fit={lead.score} /> : '—'}</TableCell>
      <TableCell className="max-w-80 whitespace-normal">
        {lead.scoring ? (
          <span className="text-muted-foreground">Scoring…</span>
        ) : lead.scoreFailed ? (
          <span className="text-muted-foreground">
            {lead.why} Claude couldn&apos;t score this one. Press Re-score.
          </span>
        ) : (
          lead.why || <span className="text-muted-foreground">Not scored yet</span>
        )}
      </TableCell>
      <TableCell>
        <Badge variant="secondary">{STATUS_LABEL[lead.status]}</Badge>
      </TableCell>
    </TableRow>
  );
}
