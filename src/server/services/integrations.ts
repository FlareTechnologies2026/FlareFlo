import { isClaudeReady } from '@/server/integrations/anthropic';
import { Integration } from '@/server/db/models/integration';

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
  const docs = await Integration.find({ workspaceId }, 'provider status').lean();
  const statusOf = (provider: string): ToolStatus => {
    const own = docs.filter((d) => d.provider === provider);
    if (!own.length) return 'missing';
    return own.some((d) => d.status === 'needs_reauth') ? 'reauth' : 'connected';
  };
  return [
    ...PROVIDERS.map(([id, label]) => ({ id, label, status: statusOf(id) })),
    { id: 'claude', label: 'Claude AI', status: isClaudeReady() ? 'ready' : 'unavailable' },
  ];
}
