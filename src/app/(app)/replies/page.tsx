import type { Metadata } from 'next';
import { ArrivesCard } from '@/components/arrives-card';
import { PageHeader } from '@/components/page-header';
import { requireWorkspace } from '@/server/auth/context';

export const metadata: Metadata = { title: 'Replies' };

export default async function RepliesPage() {
  await requireWorkspace();
  return (
    <>
      <PageHeader
        kicker="From your Gmail"
        title="Replies"
        subtitle="Everyone who wrote back, sorted so you know who to call first."
      />
      <ArrivesCard phase={6}>Answers from the people you contacted will show up here.</ArrivesCard>
    </>
  );
}
