'use server';

import { z } from 'zod';
import { objectId } from '@/lib/ids';
import { draftPatchSchema, KINDS, REVIEW_MODES } from '@/lib/queue';
import { runAction } from '@/server/action-result';
import { requireWorkspace } from '@/server/auth/context';
import * as queue from '@/server/services/queue';

const kindSchema = z.enum(KINDS);

/** The service checks the role, so every way in has the same rule. */
async function actor(): Promise<queue.Actor> {
  const { user, workspace, role } = await requireWorkspace();
  return { workspaceId: workspace.id, userId: user.id, role };
}

export async function saveDraft(itemId: unknown, patch: unknown) {
  return runAction(async () =>
    queue.updateDraft(await actor(), objectId.parse(itemId), draftPatchSchema.parse(patch)),
  );
}

export async function findEmail(itemId: unknown) {
  return runAction(async () => queue.findEmail(await actor(), objectId.parse(itemId)));
}

export async function approveMessage(itemId: unknown) {
  return runAction(async () => queue.approve(await actor(), objectId.parse(itemId)));
}

export async function skipMessage(itemId: unknown) {
  return runAction(async () => queue.skip(await actor(), objectId.parse(itemId)));
}

export async function approveSelected(kind: unknown, itemIds: unknown) {
  return runAction(async () =>
    queue.approveMany(
      await actor(),
      kindSchema.parse(kind),
      z.array(objectId).min(1).max(100).parse(itemIds),
    ),
  );
}

export async function approveTheRest(kind: unknown, expected: unknown) {
  return runAction(async () =>
    queue.approveRest(
      await actor(),
      kindSchema.parse(kind),
      z.number().int().positive().parse(expected),
    ),
  );
}

export async function changeReviewMode(kind: unknown, mode: unknown) {
  return runAction(async () =>
    queue.setReviewMode(await actor(), kindSchema.parse(kind), z.enum(REVIEW_MODES).parse(mode)),
  );
}
