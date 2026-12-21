'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useFailureToast } from '@/components/use-failure-toast';
import { retryJob } from './actions';

interface Job {
  id: string;
  name: string;
  workspaceId: string;
  code: string;
  failedAt: string;
  retried: boolean;
}

export function FailedJobs({ jobs }: { jobs: Job[] }) {
  const showFailure = useFailureToast();
  const [busy, setBusy] = useState('');

  async function retry(id: string) {
    setBusy(id);
    const result = await retryJob(id).catch(() => null);
    setBusy('');
    if (!result?.ok) return showFailure(result);
    toast.success('Started again.');
  }

  return (
    <section>
      <h2 className="mb-3 text-xl font-bold">Failed jobs</h2>
      {!jobs.length && <p>None in the last 30 days.</p>}
      <ul className="divide-y border-y">
        {jobs.map((job) => (
          <li key={job.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 text-sm break-words">
              <p className="font-semibold">
                {job.name}: {job.code}
              </p>
              <p className="text-muted-foreground">
                {job.failedAt.slice(0, 16).replace('T', ' ')} UTC
                {job.workspaceId && `, workspace ${job.workspaceId}`}
              </p>
            </div>
            {job.retried ? (
              <span className="text-muted-foreground text-sm">Started again</span>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={busy === job.id}
                onClick={() => retry(job.id)}
              >
                Try again
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
