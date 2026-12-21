'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { objectId } from '@/lib/ids';
import { INVITE_ROLES } from '@/lib/roles';
import { settingsSchema } from '@/lib/settings-schema';
import { runAction } from '@/server/action-result';
import { signOut } from '@/server/auth';
import { requireRole, requireWorkspace } from '@/server/auth/context';
import { connectApollo, disconnectApollo } from '@/server/services/integrations';
import { disconnectZoho, setAutoSave } from '@/server/services/crm';
import { addFromText, listBlocked, removeEntry } from '@/server/services/do-not-contact';
import { chooseMailbox, disconnectGmail, stopTracking } from '@/server/services/mailboxes';
import { deleteWorkspace } from '@/server/services/workspace-data';
import * as team from '@/server/services/team';
import { updateSettings } from '@/server/services/workspaces';

const id = objectId;
const role = z.enum(INVITE_ROLES);
const inviteSchema = z.object({ email: z.email('Enter a valid email address.'), role });

async function requireAdmin() {
  const { user, workspace } = await requireRole('admin');
  return { userId: user.id, workspaceId: workspace.id };
}

export async function saveSettings(input: unknown) {
  return runAction(async () => {
    const by = await requireAdmin();
    await updateSettings(by, settingsSchema.parse(input));
    revalidatePath('/', 'layout');
  });
}

export async function inviteMember(input: unknown) {
  return runAction(async () => {
    const by = await requireAdmin();
    const token = await team.createInvite(by, inviteSchema.parse(input));
    revalidatePath('/settings');
    return { link: `${getEnv().APP_URL}/invite/${token}` };
  });
}

export async function cancelInvite(inviteId: unknown) {
  return runAction(async () => {
    const by = await requireAdmin();
    await team.revokeInvite(by, id.parse(inviteId));
    revalidatePath('/settings');
  });
}

export async function setMemberRole(userId: unknown, newRole: unknown) {
  return runAction(async () => {
    const by = await requireAdmin();
    await team.changeRole(by, id.parse(userId), role.parse(newRole));
    revalidatePath('/settings');
  });
}

export async function removeTeamMember(userId: unknown) {
  return runAction(async () => {
    const by = await requireAdmin();
    await team.removeMember(by, id.parse(userId));
    revalidatePath('/settings');
  });
}

const apiKey = z
  .string()
  .trim()
  .min(1, 'Paste your Apollo API key.')
  .max(500)
  .regex(/^[\x21-\x7e]+$/, 'That does not look like an API key.');

export async function connectApolloKey(key: unknown) {
  return runAction(async () => {
    const by = await requireAdmin();
    await connectApollo(by, apiKey.parse(key));
    revalidatePath('/', 'layout');
  });
}

export async function disconnectApolloKey() {
  return runAction(async () => {
    await disconnectApollo(await requireAdmin());
    revalidatePath('/', 'layout');
  });
}

/** Your own mailbox only, so you can always take your access back, whatever your role. */
export async function disconnectMyGmail() {
  return runAction(async () => {
    const { user, workspace } = await requireWorkspace();
    const result = await disconnectGmail({ userId: user.id, workspaceId: workspace.id });
    revalidatePath('/', 'layout');
    return result;
  });
}

/** Your own mailbox only, like disconnecting. */
export async function stopReplyTracking() {
  return runAction(async () => {
    const { user, workspace } = await requireWorkspace();
    await stopTracking({ userId: user.id, workspaceId: workspace.id });
    revalidatePath('/settings');
  });
}

export async function disconnectZohoCrm() {
  return runAction(async () => {
    const result = await disconnectZoho(await requireAdmin());
    revalidatePath('/', 'layout');
    return result;
  });
}

export async function setZohoAutoSave(on: unknown) {
  return runAction(async () => {
    await setAutoSave(await requireAdmin(), z.boolean().parse(on));
    revalidatePath('/settings');
  });
}

export async function setMailbox(userId: unknown) {
  return runAction(async () => {
    await chooseMailbox(await requireAdmin(), id.parse(userId));
    revalidatePath('/', 'layout');
  });
}

export async function blockContacts(text: unknown) {
  return runAction(async () =>
    addFromText(await requireAdmin(), z.string().max(1_000_000).parse(text)),
  );
}

export async function unblockContact(entryId: unknown) {
  return runAction(async () => removeEntry(await requireAdmin(), id.parse(entryId)));
}

export async function searchBlocked(q: unknown) {
  return runAction(async () => {
    const { workspaceId } = await requireAdmin();
    return listBlocked(workspaceId, z.string().max(254).parse(q));
  });
}

/** Deletes the workspace, then ends this session. The service checks that this is the owner. */
export async function deleteThisWorkspace(typedName: unknown) {
  return runAction(async () => {
    const { user, workspace, role } = await requireWorkspace();
    const by = { workspaceId: workspace.id, userId: user.id, role };
    await deleteWorkspace(by, z.string().max(200).parse(typedName));
    await signOut({ redirect: false });
  });
}
