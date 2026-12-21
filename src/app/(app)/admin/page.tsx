import type { Metadata } from 'next';
import { PageHeader } from '@/components/page-header';
import { requireFlareAdmin } from '@/server/auth/context';
import { listSeats } from '@/server/services/network';
import { Seats } from './seats';

export const metadata: Metadata = { title: 'Admin' };

export default async function AdminPage() {
  await requireFlareAdmin();
  return (
    <>
      <PageHeader
        kicker="FlareFlo team"
        title="Admin"
        subtitle="Only people in FLARE_ADMIN_EMAILS see this page."
      />
      <Seats seats={await listSeats()} />
    </>
  );
}
