import type { Metadata } from 'next';
import { ArrivesCard } from '@/components/arrives-card';
import { PageHeader } from '@/components/page-header';
import { requireWorkspace } from '@/server/auth/context';

export const metadata: Metadata = { title: 'Find buyers' };

export default async function LeadsPage() {
  await requireWorkspace();
  return (
    <>
      <PageHeader
        kicker="Step 2 · Get customers"
        title="Find buyers"
        subtitle="People who match your ideal customer, scored and explained in plain words."
      />
      <ArrivesCard phase={3}>You will search Apollo.io for matching people here.</ArrivesCard>
    </>
  );
}
