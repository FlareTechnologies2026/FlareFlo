import { MongoDBAdapter } from '@auth/mongodb-adapter';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AuditLog } from '@/server/db/models/audit-log';
import { Membership } from '@/server/db/models/membership';
import { Workspace } from '@/server/db/models/workspace';
import {
  acceptInvite,
  changeRole,
  createInvite,
  findInvite,
  listInvites,
  removeMember,
  revokeInvite,
} from '@/server/services/team';
import { resolveWorkspace, updateSettings } from '@/server/services/workspaces';
import { makeUser, setupTestDb } from './db';

setupTestDb();

async function makeTeam() {
  const owner = await makeUser('Riya Kapoor');
  const { workspace } = await resolveWorkspace(owner);
  return { owner, workspace, by: { userId: owner.id, workspaceId: workspace.id } };
}

async function join(
  by: { userId: string; workspaceId: string },
  name: string,
  role: 'admin' | 'member',
) {
  const user = await makeUser(name);
  await acceptInvite(await createInvite(by, { email: user.email, role }), user);
  return user;
}

describe('first sign-in', () => {
  it('creates a workspace with the user as owner, then reuses it', async () => {
    const { owner, workspace } = await makeTeam();
    expect(workspace.name).toBe("Riya's workspace");
    expect(workspace.settings).toMatchObject({
      senderName: 'Riya',
      onApprove: 'draft',
      dailySendCap: 50,
      customerReviewMode: 'review',
    });
    const again = await resolveWorkspace(owner);
    expect(again).toMatchObject({ role: 'owner', workspace: { id: workspace.id } });
    expect(await Workspace.countDocuments()).toBe(1);
  });

  it('creates only one workspace when requests race', async () => {
    const user = await makeUser('Omar Haddad');
    const results = await Promise.all(Array.from({ length: 8 }, () => resolveWorkspace(user)));
    expect(new Set(results.map((r) => r.workspace.id)).size).toBe(1);
    expect(await Workspace.countDocuments()).toBe(1);
    expect(await Membership.countDocuments()).toBe(1);
  });

  it('works with users made by the Auth.js adapter', async () => {
    const adapter = MongoDBAdapter(async () => mongoose.connection.getClient(), {
      databaseName: 'test',
    });
    const user = await adapter.createUser!({
      id: 'new',
      name: 'Ana',
      email: 'ana@example.com',
      emailVerified: null,
    });
    await adapter.linkAccount!({
      userId: user.id,
      type: 'oidc',
      provider: 'google',
      providerAccountId: 'g1',
    });
    await adapter.createSession!({
      sessionToken: 's1',
      userId: user.id,
      expires: new Date(Date.now() + 60_000),
    });
    const { workspace } = await resolveWorkspace({ id: user.id, name: 'Ana', email: user.email });
    const found = await adapter.getSessionAndUser!('s1');
    expect(found?.user.id).toBe(user.id);
    expect(
      (await adapter.getUserByAccount!({ provider: 'google', providerAccountId: 'g1' }))?.id,
    ).toBe(user.id);
    expect(workspace.ownerId).toBe(user.id);
  });
});

describe('invites', () => {
  it('lets someone join with the chosen role, without a workspace of their own', async () => {
    const { by, workspace } = await makeTeam();
    const admin = await join(by, 'Ananya Iyer', 'admin');
    expect(await resolveWorkspace(admin)).toMatchObject({
      role: 'admin',
      workspace: { id: workspace.id },
    });
    expect(await Workspace.countDocuments()).toBe(1);
  });

  it('works once, and only for the invited email', async () => {
    const { by } = await makeTeam();
    const invited = await makeUser('Daniel Brooks');
    const other = await makeUser('Someone Else');
    const token = await createInvite(by, { email: 'DANIEL.brooks@example.com', role: 'member' });
    await expect(acceptInvite(token, other)).rejects.toMatchObject({ code: 'invite_invalid' });
    await acceptInvite(token, invited);
    await expect(acceptInvite(token, invited)).rejects.toMatchObject({ code: 'invite_invalid' });
  });

  it('stops working when cancelled or replaced by a newer link', async () => {
    const { by } = await makeTeam();
    const input = { email: 'new@example.com', role: 'member' as const };
    const first = await createInvite(by, input);
    const second = await createInvite(by, input);
    expect(await findInvite(first)).toBeNull();
    expect(await findInvite(second)).toMatchObject({ email: input.email });
    const [open] = await listInvites(by.workspaceId);
    await revokeInvite(by, open.id);
    expect(await findInvite(second)).toBeNull();
  });
});

describe('team changes', () => {
  it('protects the owner and yourself', async () => {
    const { by, owner } = await makeTeam();
    const admin = await join(by, 'Ananya Iyer', 'admin');
    const asAdmin = { userId: admin.id, workspaceId: by.workspaceId };
    await expect(changeRole(asAdmin, owner.id, 'member')).rejects.toMatchObject({ status: 404 });
    await expect(removeMember(asAdmin, owner.id)).rejects.toMatchObject({ status: 404 });
    await expect(changeRole(asAdmin, admin.id, 'member')).rejects.toMatchObject({
      code: 'own_role',
    });
  });

  it("can't touch another workspace's members", async () => {
    const { by } = await makeTeam();
    const member = await join(by, 'Daniel Brooks', 'member');
    const outsider = await makeUser('Omar Haddad');
    const { workspace } = await resolveWorkspace(outsider);
    const asOutsider = { userId: outsider.id, workspaceId: workspace.id };
    await expect(removeMember(asOutsider, member.id)).rejects.toMatchObject({ status: 404 });
    expect(await Membership.countDocuments({ workspaceId: by.workspaceId })).toBe(2);
  });

  it('gives a removed person their own workspace on the next visit', async () => {
    const { by } = await makeTeam();
    const member = await join(by, 'Daniel Brooks', 'member');
    await removeMember(by, member.id);
    const next = await resolveWorkspace(member);
    expect(next.role).toBe('owner');
    expect(next.workspace.id).not.toBe(by.workspaceId);
  });
});

it('saves settings, keeps review modes, and writes an audit entry', async () => {
  const { by, owner } = await makeTeam();
  await Workspace.updateOne({ _id: by.workspaceId }, { 'settings.customerReviewMode': 'first10' });
  await updateSettings(by, {
    name: 'Northwind',
    senderName: 'R',
    bookingUrl: '',
    onApprove: 'send',
    dailySendCap: 20,
    emailFooter: '1 Main St',
  });
  const { workspace } = await resolveWorkspace(owner);
  expect(workspace).toMatchObject({
    name: 'Northwind',
    settings: { onApprove: 'send', dailySendCap: 20, customerReviewMode: 'first10' },
  });
  expect(await AuditLog.countDocuments({ action: 'settings.updated', userId: owner.id })).toBe(1);
});
