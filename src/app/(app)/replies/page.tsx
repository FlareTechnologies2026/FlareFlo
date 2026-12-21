import type { Metadata } from 'next';
import { replyFilterSchema } from '@/lib/replies';
import { hasRole } from '@/lib/roles';
import { requireWorkspace } from '@/server/auth/context';
import { listReplies } from '@/server/services/replies';
import { Replies } from './replies';

export const metadata: Metadata = { title: 'Replies' };

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function RepliesPage({ searchParams }: Props) {
  const { user, workspace, role } = await requireWorkspace();
  const filter = replyFilterSchema.parse(await searchParams);
  return (
    <Replies
      data={await listReplies(workspace.id, filter)}
      tag={filter.tag}
      userId={user.id}
      isAdmin={hasRole(role, 'admin')}
    />
  );
}
