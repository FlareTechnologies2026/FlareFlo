import type { Metadata } from 'next';
import { z } from 'zod';
import { PageHeader } from '@/components/page-header';
import { objectId } from '@/lib/ids';
import { KINDS } from '@/lib/queue';
import { hasRole } from '@/lib/roles';
import { requireWorkspace } from '@/server/auth/context';
import { getDelivery } from '@/server/services/delivery';
import { getQueue } from '@/server/services/queue';
import { Approvals } from './approvals';

export const metadata: Metadata = { title: 'Approve' };

const viewSchema = z.object({
  kind: z.enum(KINDS).catch('customer'),
  page: z.coerce.number().int().min(1).max(1000).catch(1),
  done: z.literal('1').optional().catch(undefined),
  /** Set when the user arrives from a finished writing job. */
  batch: objectId.optional().catch(undefined),
});

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ApprovalsPage({ searchParams }: Props) {
  const { user, workspace, role } = await requireWorkspace();
  const { kind, page, done, batch } = viewSchema.parse(await searchParams);
  const [queue, delivery] = await Promise.all([
    getQueue(workspace.id, { kind, page, showDone: done === '1' }),
    getDelivery(workspace.id),
  ]);
  return (
    <>
      <PageHeader
        kicker="You stay in control"
        title="Approve messages"
        subtitle="Read them, change anything, then approve. You decide how personal each campaign is."
      />
      <Approvals
        key={kind}
        queue={queue}
        delivery={delivery}
        userId={user.id}
        showDone={done === '1'}
        justWritten={Boolean(batch)}
        isAdmin={hasRole(role, 'admin')}
        onApprove={workspace.settings.onApprove}
      />
    </>
  );
}
