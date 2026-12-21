import type { Metadata } from 'next';
import { PageHeader } from '@/components/page-header';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getEnv } from '@/lib/env';
import { requireFlareAdmin } from '@/server/auth/context';
import { getOverview } from '@/server/services/admin';
import { listFailedJobs } from '@/server/services/failed-jobs';
import { checkHealth } from '@/server/services/health';
import { listSeats } from '@/server/services/network';
import { FailedJobs } from './failed-jobs';
import { Seats } from './seats';

export const metadata: Metadata = { title: 'Admin' };

const number = (value: number) => value.toLocaleString('en-US');

export default async function AdminPage() {
  await requireFlareAdmin();
  const [overview, jobs, seats, health] = await Promise.all([
    getOverview(),
    listFailedJobs(),
    listSeats(),
    checkHealth(),
  ]);
  return (
    <>
      <PageHeader
        kicker="FlareFlo team"
        title="Admin"
        subtitle="Only people in FLARE_ADMIN_EMAILS see this page."
      />
      <div className="grid gap-8">
        <p>
          Worker: <strong>{health.worker === 'ok' ? 'running' : 'not seen for 2 minutes'}</strong>.
          Email: <strong>{getEnv().SENDING_DISABLED ? 'stopped for everyone' : 'on'}</strong>.
        </p>
        <Section
          title={`Workspaces (${number(overview.total)})`}
          note="The newest 200. Emails sent and AI tokens are for the last 30 days."
          head={['Name', 'Since', 'Members', 'People', 'Sent', 'AI tokens']}
          rows={overview.workspaces.map((w) => [
            w.name,
            w.since,
            number(w.members),
            number(w.leads),
            number(w.sent),
            number(w.tokens),
          ])}
        />
        <Section
          title="Emails per day"
          note="The last 14 days, in UTC."
          head={['Day', 'Sent', 'Saved as drafts']}
          rows={overview.days.map((d) => [d.day, number(d.sent), number(d.drafts)])}
        />
        <Section
          title="AI use"
          note="The last 30 days, by what it was for."
          head={['For', 'Calls', 'Tokens']}
          rows={overview.purposes.map((p) => [p.purpose, number(p.calls), number(p.tokens)])}
        />
        <FailedJobs jobs={jobs} />
        <Seats seats={seats} />
      </div>
    </>
  );
}

interface SectionProps {
  title: string;
  note: string;
  head: string[];
  rows: string[][];
}

function Section({ title, note, head, rows }: SectionProps) {
  return (
    <section className="min-w-0">
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="text-muted-foreground mb-3 text-sm">{note}</p>
      {rows.length ? (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                {head.map((label, i) => (
                  <TableHead key={label} className={i ? 'text-right' : 'pl-3'}>
                    {label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, r) => (
                <TableRow key={r}>
                  {row.map((value, i) => (
                    <TableCell key={i} className={i ? 'text-right tabular-nums' : 'pl-3'}>
                      {value}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p>Nothing yet.</p>
      )}
    </section>
  );
}
