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
  | 'messages.released'
  | 'message.retried'
  | 'message.drafted'
  | 'message.sent'
  | 'sending.paused'
  | 'sending.resumed'
  | 'mailbox.changed'
  | 'do_not_contact.added'
  | 'do_not_contact.removed'
  | 'reply_tracking.changed'
  | 'reply.tagged'
  | 'reply.saved_to_crm'
  | 'deck.uploaded'
  | 'seat.freed'
  | 'job.retried'
  | 'data.exported'
  | 'review_mode.changed';

/** Never put secrets or message bodies in `details`. */
export async function audit(
  entry: { workspaceId: string; userId: string },
  action: AuditAction,
  details: Record<string, unknown> = {},
) {
  await AuditLog.create({ ...entry, action, details });
}
