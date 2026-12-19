import type { Metadata } from 'next';
import { ArrivesCard } from '@/components/arrives-card';
import { PageHeader } from '@/components/page-header';
import { requireWorkspace } from '@/server/auth/context';

export const metadata: Metadata = { title: 'Meet founders' };

export default async function NetworkPage() {
  await requireWorkspace();
  return (
    <>
      <PageHeader
        kicker="Founder network"
        title="Meet founders"
        subtitle="A private founders' club. Book 1:1s, swap referrals, find partners. One seat per business category."
      />
      <ArrivesCard phase={8}>You will claim your seat and meet other founders here.</ArrivesCard>
    </>
  );
}
