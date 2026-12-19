import type { Metadata } from 'next';
import { leadFilterSchema } from '@/lib/leads';
import { requireWorkspace } from '@/server/auth/context';
import { getIcpForm } from '@/server/services/icp';
import { splitList } from '@/lib/icp';
import { listLeads } from '@/server/services/leads';
import { Leads } from './leads';

export const metadata: Metadata = { title: 'Find buyers' };

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function LeadsPage({ searchParams }: Props) {
  const { workspace } = await requireWorkspace();
  const filter = leadFilterSchema.parse(await searchParams);
  const [list, icp] = await Promise.all([
    listLeads(workspace.id, filter),
    getIcpForm(workspace.id),
  ]);
  const chips = [
    ...splitList(icp.titles),
    ...splitList(icp.places),
    ...icp.sizes.map((size) => `${size} people`),
  ];
  return <Leads list={list} filter={filter} chips={chips} />;
}
