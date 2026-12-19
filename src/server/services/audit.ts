import { AuditLog } from '@/server/db/models/audit-log';

export type AuditAction =
  | 'settings.updated'
  | 'invite.created'
  | 'invite.revoked'
  | 'invite.accepted'
  | 'member.role_changed'
  | 'member.removed'
  | 'integration.connected'
  | 'integration.disconnected'
  | 'message.approved'
  | 'message.skipped'
  | 'messages.bulk_approved'
  | 'review_mode.changed';

/** Never put secrets or message bodies in `details`. */
export async function audit(
  entry: { workspaceId: string; userId: string },
  action: AuditAction,
  details: Record<string, unknown> = {},
) {
  await AuditLog.create({ ...entry, action, details });
}
