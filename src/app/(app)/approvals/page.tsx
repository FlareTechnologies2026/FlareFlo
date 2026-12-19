import type { Metadata } from 'next';
import { ArrivesCard } from '@/components/arrives-card';
import { PageHeader } from '@/components/page-header';
import { requireWorkspace } from '@/server/auth/context';

export const metadata: Metadata = { title: 'Approve' };

export default async function ApprovalsPage() {
  await requireWorkspace();
  return (
    <>
      <PageHeader
        kicker="You stay in control"
        title="Approve messages"
        subtitle="Read them, change anything, then approve. You decide how personal each campaign is."
      />
      <ArrivesCard phase={4}>
        Messages will wait here for your OK. Nothing goes out without you.
      </ArrivesCard>
    </>
  );
}
