import { encrypt } from '@/lib/crypto';
import { AppError, NeedsReauth } from '@/lib/errors';
import { testKey } from '@/server/integrations/apollo';
import { isClaudeReady } from '@/server/integrations/anthropic';
import { Integration } from '@/server/db/models/integration';
import { audit } from './audit';
import { getMailboxes } from './mailboxes';

export type ToolStatus = 'missing' | 'connected' | 'reauth' | 'ready' | 'unavailable';

export interface ConnectedTool {
  id: string;
  label: string;
  status: ToolStatus;
}

const PROVIDERS = [
  ['apollo', 'Apollo.io'],
  ['gmail', 'Gmail'],
  ['zoho', 'Zoho CRM'],
] as const;

export async function listConnectedTools(workspaceId: string): Promise<ConnectedTool[]> {
  const [docs, { sender }] = await Promise.all([
    Integration.find({ workspaceId }, 'provider status').lean(),
    getMailboxes(workspaceId),
  ]);
  const statusOf = (provider: string): ToolStatus => {
    // Several people can connect Gmail. The one that sends is the one that matters.
    const status =
      provider === 'gmail' ? sender?.status : docs.find((doc) => doc.provider === provider)?.status;
    if (!status) return 'missing';
    return status === 'needs_reauth' ? 'reauth' : 'connected';
  };
  return [
    ...PROVIDERS.map(([id, label]) => ({ id, label, status: statusOf(id) })),
    { id: 'claude', label: 'Claude AI', status: isClaudeReady() ? 'ready' : 'unavailable' },
  ];
}

type Actor = { workspaceId: string; userId: string };

/** Tries the key first. A key Apollo refuses is never saved. */
export async function connectApollo(by: Actor, apiKey: string) {
  await testKey(apiKey).catch((error: unknown) => {
    if (error instanceof NeedsReauth) {
      throw new AppError('bad_key', "Apollo didn't accept that key. Copy it again and retry.");
    }
    throw error;
  });
  const save = () =>
    Integration.updateOne(
      { workspaceId: by.workspaceId, provider: 'apollo' },
      { userId: by.userId, status: 'connected', encryptedSecret: encrypt(apiKey) },
      { upsert: true },
    );
  await Integration.init();
  await save().catch((error: { code?: number }) => {
    if (error.code === 11000) return save(); // someone else connected at the same moment
    throw error;
  });
  await audit(by, 'integration.connected', { provider: 'apollo' });
}

export async function disconnectApollo(by: Actor) {
  const { deletedCount } = await Integration.deleteMany({
    workspaceId: by.workspaceId,
    provider: 'apollo',
  });
  if (deletedCount) await audit(by, 'integration.disconnected', { provider: 'apollo' });
}
