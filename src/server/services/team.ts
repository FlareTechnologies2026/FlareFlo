import { createHash, randomBytes } from 'node:crypto';
import { AppError, NotFound } from '@/lib/errors';
import type { InviteRole, Role } from '@/lib/roles';
import { Invite } from '@/server/db/models/invite';
import { Membership } from '@/server/db/models/membership';
import { User } from '@/server/db/models/user';
import { Workspace } from '@/server/db/models/workspace';
import { audit } from './audit';
import { disconnectGmail } from './mailboxes';
import type { SessionUser } from './workspaces';

const INVITE_DAYS = 7;

type Actor = { workspaceId: string; userId: string };

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const pending = () => ({ status: 'pending' as const, expiresAt: { $gt: new Date() } });

export async function listMembers(workspaceId: string) {
  const memberships = await Membership.find({ workspaceId }).sort({ createdAt: 1 }).lean();
  const users = await User.find({ _id: { $in: memberships.map((m) => m.userId) } }).lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return memberships.map((m) => {
    const user = byId.get(String(m.userId));
    return {
      userId: String(m.userId),
      role: m.role as Role,
      name: user?.name ?? '',
      email: user?.email ?? '',
    };
  });
}
export type TeamMember = Awaited<ReturnType<typeof listMembers>>[number];

export async function listInvites(workspaceId: string) {
  const invites = await Invite.find({ workspaceId, ...pending() })
    .sort({ createdAt: -1 })
    .lean();
  return invites.map((i) => ({
    id: String(i._id),
    email: i.email,
    role: i.role as InviteRole,
    expiresAt: i.expiresAt.toISOString(),
  }));
}
export type PendingInvite = Awaited<ReturnType<typeof listInvites>>[number];

/** Returns the raw token. It is not stored, so the link can only be shown now. */
export async function createInvite(by: Actor, input: { email: string; role: InviteRole }) {
  const email = input.email.toLowerCase();
  const existing = await User.findOne({ email }, '_id').lean();
  if (
    existing &&
    (await Membership.exists({ workspaceId: by.workspaceId, userId: existing._id }))
  ) {
    throw new AppError('already_member', 'That person is already on your team.');
  }
  // A new link for the same person replaces the old one.
  await Invite.updateMany(
    { workspaceId: by.workspaceId, email, status: 'pending' },
    { status: 'revoked' },
  );
  const token = randomBytes(32).toString('base64url');
  await Invite.create({
    workspaceId: by.workspaceId,
    email,
    role: input.role,
    tokenHash: hash(token),
    invitedBy: by.userId,
    expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
  });
  await audit(by, 'invite.created', { email, role: input.role });
  return token;
}

export async function revokeInvite(by: Actor, inviteId: string) {
  const invite = await Invite.findOneAndUpdate(
    { _id: inviteId, workspaceId: by.workspaceId, status: 'pending' },
    { status: 'revoked' },
  );
  if (!invite) throw new NotFound('That invite is no longer open.');
  await audit(by, 'invite.revoked', { email: invite.email });
}

export async function findInvite(token: string) {
  const invite = await Invite.findOne({ tokenHash: hash(token), ...pending() }).lean();
  if (!invite) return null;
  const workspace = await Workspace.findById(invite.workspaceId, 'name').lean();
  if (!workspace) return null;
  return { email: invite.email, role: invite.role as InviteRole, workspaceName: workspace.name };
}

export async function acceptInvite(token: string, user: SessionUser) {
  const email = user.email.toLowerCase();
  // The status check is part of the update, so a link works once.
  const invite = await Invite.findOneAndUpdate(
    { tokenHash: hash(token), email, ...pending() },
    { status: 'accepted' },
  );
  if (!invite) {
    throw new AppError(
      'invite_invalid',
      'This invite is for another email address, or it has expired. Ask for a new link.',
    );
  }
  await Membership.init();
  await Membership.updateOne(
    { workspaceId: invite.workspaceId, userId: user.id },
    { $setOnInsert: { role: invite.role } },
    { upsert: true },
  );
  await User.updateOne({ _id: user.id }, { defaultWorkspaceId: invite.workspaceId });
  await audit({ workspaceId: String(invite.workspaceId), userId: user.id }, 'invite.accepted', {
    role: invite.role,
  });
}

export async function changeRole(by: Actor, userId: string, role: InviteRole) {
  if (userId === by.userId) throw new AppError('own_role', "You can't change your own role.");
  const before = await Membership.findOneAndUpdate(
    { workspaceId: by.workspaceId, userId, role: { $ne: 'owner' } },
    { role },
  );
  if (!before) throw new NotFound("That person isn't on your team, or they own the workspace.");
  await audit(by, 'member.role_changed', { memberId: userId, from: before.role, to: role });
}

export async function removeMember(by: Actor, userId: string) {
  if (userId === by.userId) throw new AppError('own_membership', "You can't remove yourself.");
  const removed = await Membership.findOneAndDelete({
    workspaceId: by.workspaceId,
    userId,
    role: { $ne: 'owner' },
  });
  if (!removed) throw new NotFound("That person isn't on your team, or they own the workspace.");
  await disconnectGmail(by, userId); // their mailbox leaves with them
  await audit(by, 'member.removed', { memberId: userId, role: removed.role });
}
