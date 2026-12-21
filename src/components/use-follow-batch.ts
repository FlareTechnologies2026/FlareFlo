import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { Kind } from '@/lib/queue';
import type { BatchProgress } from '@/server/services/writing';

const POLL_MS = 3000;

/**
 * Refreshes the page while the worker scores or writes, then goes to the messages once the writing
 * job this page was following is finished.
 */
export function useFollowBatch(batch: BatchProgress | null, scoring: boolean, kind: Kind) {
  const router = useRouter();
  const writing = batch?.status === 'running';
  const following = useRef<string>(undefined);

  useEffect(() => {
    if (!scoring && !writing) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [scoring, writing, router]);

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
    router.push(`/approvals?kind=${kind}&batch=${batch.id}`);
  }, [batch, kind, router]);

  const follow = useCallback((batchId: string) => {
    following.current = batchId;
  }, []);
  return { writing, follow };
}
