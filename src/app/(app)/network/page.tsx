import type { Metadata } from 'next';
import { PageHeader } from '@/components/page-header';
import { getEnv } from '@/lib/env';
import { founderFilterSchema } from '@/lib/network';
import { requireWorkspace } from '@/server/auth/context';
import { countFounders, getMyCard, listFounders, listIntros } from '@/server/services/network';
import { getRaiseForm } from '@/server/services/raise-profile';
import { CardForm } from './card-form';
import { Founders } from './founders';
import { JoinFirst } from './join-first';
import { Requests } from './requests';

export const metadata: Metadata = { title: 'Meet founders' };

export default async function NetworkPage({ searchParams }: PageProps<'/network'>) {
  const { user, workspace } = await requireWorkspace();
  const filter = founderFilterSchema.parse(await searchParams);
  const card = await getMyCard(user.id);
  const [club, requests, raise] = await Promise.all([
    card?.hasSeat ? listFounders(user.id, filter) : null,
    card ? listIntros(user.id) : [],
    card ? null : getRaiseForm(workspace.id),
  ]);
  const start = {
    name: user.name,
    company: raise?.company ?? '',
    city: '',
    category: '',
    offer: '',
    ask: '',
    bookingUrl: workspace.settings.bookingUrl,
    linkedinUrl: '',
  };
  return (
    <>
      <PageHeader
        kicker="Founder network"
        title="Meet founders"
        subtitle="A private founders' club. Book 1:1s, swap referrals, find partners. One seat per business category."
      />
      <div className="grid items-start gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
        <CardForm key={card ? 'mine' : 'new'} card={card} start={start} />
        <div className="grid min-w-0 gap-6">
          {requests.length > 0 && <Requests requests={requests} />}
          {club && card ? (
            <Founders
              club={club}
              filter={filter}
              myCategory={card.category}
              inviteLink={getEnv().APP_URL}
            />
          ) : (
            <JoinFirst count={await countFounders()} />
          )}
        </div>
      </div>
    </>
  );
}
