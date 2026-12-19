import type { Metadata } from 'next';
import { requireWorkspace } from '@/server/auth/context';
import { getIcpForm } from '@/server/services/icp';
import { IcpQuestions } from './icp-questions';

export const metadata: Metadata = { title: 'Who you sell to' };

export default async function IdealCustomerPage() {
  const { workspace } = await requireWorkspace();
  return <IcpQuestions initial={await getIcpForm(workspace.id)} />;
}
