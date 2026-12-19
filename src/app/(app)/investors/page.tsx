import type { Metadata } from 'next';
import { ArrivesCard } from '@/components/arrives-card';
import { PageHeader } from '@/components/page-header';
import { requireWorkspace } from '@/server/auth/context';

export const metadata: Metadata = { title: 'Raise money' };

export default async function InvestorsPage() {
  await requireWorkspace();
  return (
    <>
      <PageHeader
        kicker="Find investors"
        title="Raise money"
        subtitle="Investors who back companies like yours, and a plain reason why each one fits."
      />
      <ArrivesCard phase={7}>
        You will get feedback on your pitch deck and find investors here.
      </ArrivesCard>
    </>
  );
}
