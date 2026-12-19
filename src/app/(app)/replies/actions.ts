'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { objectId } from '@/lib/ids';
import { REPLY_TAGS } from '@/lib/replies';
import { runAction } from '@/server/action-result';
import { requireWorkspace } from '@/server/auth/context';
import { audit } from '@/server/services/audit';
import { saveToZoho } from '@/server/services/crm';
import { changeTag, requestCheck } from '@/server/services/replies';

async function actor() {
  const { user, workspace } = await requireWorkspace();
  return { userId: user.id, workspaceId: workspace.id };
}

export async function checkNow() {
  return runAction(async () => {
    await requestCheck(await actor());
    revalidatePath('/replies');
  });
}

export async function setTag(replyId: unknown, tag: unknown) {
  return runAction(async () => {
    await changeTag(await actor(), objectId.parse(replyId), z.enum(REPLY_TAGS).parse(tag));
    revalidatePath('/replies');
  });
}

export async function saveReplyToZoho(replyId: unknown) {
  return runAction(async () => {
    const by = await actor();
    const id = objectId.parse(replyId);
    await saveToZoho(by.workspaceId, id);
    await audit(by, 'reply.saved_to_crm', { replyId: id });
    revalidatePath('/replies');
  });
}
