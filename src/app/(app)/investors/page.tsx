import type { Metadata } from 'next';
import { leadFilterSchema } from '@/lib/leads';
import { requireWorkspace } from '@/server/auth/context';
import { listDecks } from '@/server/services/decks';
import { listLeads } from '@/server/services/leads';
import { getRaiseForm } from '@/server/services/raise-profile';
import { getLatestBatch } from '@/server/services/writing';
import { RaiseMoney } from './raise-money';

export const metadata: Metadata = { title: 'Raise money' };

export default async function InvestorsPage({ searchParams }: PageProps<'/investors'>) {
  const { user, workspace } = await requireWorkspace();
  const { page } = leadFilterSchema.parse(await searchParams);
  const [form, decks, list, batch] = await Promise.all([
    getRaiseForm(workspace.id),
    listDecks(workspace.id),
    listLeads(workspace.id, { fit: undefined, status: undefined, q: '', page }, 'investor'),
    getLatestBatch({ workspaceId: workspace.id, userId: user.id }, 'investor'),
  ]);
  return <RaiseMoney initial={form} decks={decks} list={list} batch={batch} />;
}
