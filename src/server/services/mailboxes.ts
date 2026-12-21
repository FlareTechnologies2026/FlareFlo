import { decrypt, encrypt } from '@/lib/crypto';
import { AppError, NotFound } from '@/lib/errors';
import { Integration } from '@/server/db/models/integration';
import { User } from '@/server/db/models/user';
import { Workspace } from '@/server/db/models/workspace';
import { getAddress } from '@/server/integrations/gmail';
import { exchangeCode, GMAIL_COMPOSE, revokeAccess } from '@/server/integrations/google-oauth';
import { audit } from './audit';

type Actor = { workspaceId: string; userId: string };

export interface MailboxInfo {
  userId: string;
  name: string;
  address: string;
  status: 'connected' | 'needs_reauth';
  scopes: string[];
}

interface GmailMeta {
  address?: string;
  scopes?: string[];
}

/** Everyone's connected Gmail, and the one that sends. */
export async function getMailboxes(workspaceId: string) {
  const [docs, workspace] = await Promise.all([
    Integration.find({ workspaceId, provider: 'gmail' }).sort({ createdAt: 1 }).lean(),
    Workspace.findById(workspaceId, 'ownerId settings.mailboxUserId').lean(),
  ]);
  const users = docs.length
    ? await User.find({ _id: { $in: docs.map((doc) => doc.userId) } }, 'name').lean()
    : [];
  const names = new Map(users.map((user) => [String(user._id), user.name ?? '']));
  const mailboxes = docs.map((doc): MailboxInfo => {
    const { address = '', scopes = [] } = (doc.meta ?? {}) as GmailMeta;
    const userId = String(doc.userId);
    return { userId, name: names.get(userId) ?? '', address, status: doc.status, scopes };
  });
  const of = (userId: unknown) => mailboxes.find((box) => box.userId === String(userId));
  // The chosen one, else the owner's, else whoever connected first.
  const sender = of(workspace?.settings?.mailboxUserId) ?? of(workspace?.ownerId) ?? mailboxes[0];
  return { mailboxes, sender: sender ?? null };
}

/** Finishes connecting, after Google sent the user back with a code. */
export async function connectGmail(by: Actor, code: string) {
  const { workspaceId, userId } = by;
  const { accessToken, refreshToken, scopes } = await exchangeCode(code);
  // Google lets people untick a permission, so check what we really got.
  if (!scopes.includes(GMAIL_COMPOSE)) {
    throw new AppError('missing_scope', 'Google did not give FlareFlo access to write email.');
  }
  if (!refreshToken) throw new AppError('no_refresh_token', 'Google did not finish connecting.');
  const address = await getAddress(accessToken);

  const own = { workspaceId, userId, provider: 'gmail' as const };
  const before = await Integration.findOne(own).select('+encryptedSecret').lean();
  await Integration.init(); // the unique index must exist first
  const save = () =>
    Integration.updateOne(
      own,
      { status: 'connected', encryptedSecret: encrypt(refreshToken), meta: { address, scopes } },
      { upsert: true },
    );
  await save().catch((error: { code?: number }) => {
    if (error.code === 11000) return save(); // connected in two tabs at once
    throw error;
  });
  const oldAddress = (before?.meta as GmailMeta | undefined)?.address;
  if (before?.encryptedSecret && oldAddress && oldAddress !== address) {
    await revokeAccess(decrypt(before.encryptedSecret));
  }
  await audit(by, 'integration.connected', { provider: 'gmail' });
}

/** Deletes our copy of the access, and asks Google to end it. */
export async function disconnectGmail(by: Actor, mailboxUserId = by.userId) {
  const { workspaceId } = by;
  const doc = await Integration.findOneAndDelete({
    workspaceId,
    userId: mailboxUserId,
    provider: 'gmail',
  })
    .select('+encryptedSecret')
    .lean();
  if (!doc) return { revoked: true };
  await Workspace.updateOne(
    { _id: workspaceId, 'settings.mailboxUserId': mailboxUserId },
    { $unset: { 'settings.mailboxUserId': 1 } },
  );
  await audit(by, 'integration.disconnected', { provider: 'gmail', memberId: mailboxUserId });
  return { revoked: !doc.encryptedSecret || (await revokeAccess(decrypt(doc.encryptedSecret))) };
}

/** Picks whose Gmail sends the workspace's email. */
export async function chooseMailbox(by: Actor, userId: string) {
  const { workspaceId } = by;
  if (!(await Integration.exists({ workspaceId, userId, provider: 'gmail' }))) {
    throw new NotFound("That person's Gmail isn't connected.");
  }
  await Workspace.updateOne({ _id: workspaceId }, { 'settings.mailboxUserId': userId });
  await audit(by, 'mailbox.changed', { memberId: userId });
}
