import type { Metadata } from 'next';
import { ArrivesCard } from '@/components/arrives-card';
import { PageHeader } from '@/components/page-header';
import { requireWorkspace } from '@/server/auth/context';

export const metadata: Metadata = { title: 'Who you sell to' };

export default async function IdealCustomerPage() {
  await requireWorkspace();
  return (
    <>
      <PageHeader
        kicker="Step 1 · Get customers"
        title="Who do you sell to?"
        subtitle="10 quick answers. FlareFlo uses them to find people and write every message."
      />
      <ArrivesCard phase={2}>
        You will describe your ideal customer here, with help from Claude.
      </ArrivesCard>
    </>
  );
}
