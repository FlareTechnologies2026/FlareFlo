'use server';

import { z } from 'zod';
import { objectId } from '@/lib/ids';
import { draftPatchSchema, KINDS, ON_APPROVE, REVIEW_MODES } from '@/lib/queue';
import { runAction } from '@/server/action-result';
import { requireWorkspace } from '@/server/auth/context';
import * as delivery from '@/server/services/delivery';
import * as queue from '@/server/services/queue';

const kindSchema = z.enum(KINDS);
/** What the button said: save a draft, or send. The service refuses if that is no longer true. */
const expectedSchema = z.enum(ON_APPROVE);
const countSchema = z.number().int().positive();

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

export async function approveMessage(itemId: unknown, expected: unknown) {
  return runAction(async () =>
    queue.approve(await actor(), objectId.parse(itemId), expectedSchema.parse(expected)),
  );
}

export async function skipMessage(itemId: unknown) {
  return runAction(async () => queue.skip(await actor(), objectId.parse(itemId)));
}

export async function approveSelected(kind: unknown, itemIds: unknown, expected: unknown) {
  return runAction(async () =>
    queue.approveMany(
      await actor(),
      kindSchema.parse(kind),
      z.array(objectId).min(1).max(100).parse(itemIds),
      expectedSchema.parse(expected),
    ),
  );
}

export async function approveTheRest(kind: unknown, count: unknown, expected: unknown) {
  return runAction(async () =>
    queue.approveRest(
      await actor(),
      kindSchema.parse(kind),
      countSchema.parse(count),
      expectedSchema.parse(expected),
    ),
  );
}

export async function changeReviewMode(kind: unknown, mode: unknown) {
  return runAction(async () =>
    queue.setReviewMode(await actor(), kindSchema.parse(kind), z.enum(REVIEW_MODES).parse(mode)),
  );
}

export async function getDeliveryResult(itemId: unknown) {
  return runAction(async () =>
    delivery.getResult((await actor()).workspaceId, objectId.parse(itemId)),
  );
}

export async function retryMessage(itemId: unknown, expected: unknown, sure: unknown) {
  return runAction(async () =>
    delivery.retry(
      await actor(),
      objectId.parse(itemId),
      expectedSchema.parse(expected),
      z.boolean().parse(sure),
    ),
  );
}

export async function deliverHeld(count: unknown, expected: unknown) {
  return runAction(async () =>
    delivery.releaseHeld(await actor(), countSchema.parse(count), expectedSchema.parse(expected)),
  );
}

export async function pauseSending(paused: unknown) {
  return runAction(async () => delivery.setPaused(await actor(), z.boolean().parse(paused)));
}
