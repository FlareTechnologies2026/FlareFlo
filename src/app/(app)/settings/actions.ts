'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getEnv } from '@/lib/env';
import { INVITE_ROLES } from '@/lib/roles';
import { settingsSchema } from '@/lib/settings-schema';
import { runAction } from '@/server/action-result';
import { requireRole } from '@/server/auth/context';
import * as team from '@/server/services/team';
import { updateSettings } from '@/server/services/workspaces';

const id = z.string().regex(/^[a-f\d]{24}$/i, 'Unknown person.');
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
