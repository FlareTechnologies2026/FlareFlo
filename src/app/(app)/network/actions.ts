'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { objectId } from '@/lib/ids';
import { noteSchema, profileSchema } from '@/lib/network';
import { runAction } from '@/server/action-result';
import { requireWorkspace } from '@/server/auth/context';
import * as network from '@/server/services/network';

const ideasSchema = z.object({
  category: z.string().trim().min(1).max(60),
  city: z.string().trim().min(1).max(60),
  company: z.string().max(80),
  offer: z.string().max(300),
});

const userId = async () => (await requireWorkspace()).user.id;

export async function saveCard(input: unknown) {
  return runAction(async () => {
    await network.saveCard(await userId(), profileSchema.parse(input));
    revalidatePath('/network');
  });
}

export async function suggestCategories(input: unknown) {
  return runAction(async () => {
    const { workspace } = await requireWorkspace();
    return network.suggestSeats({ workspaceId: workspace.id }, ideasSchema.parse(input));
  });
}

export async function showMyCard(visible: unknown) {
  return runAction(async () => {
    await network.setVisible(await userId(), z.boolean().parse(visible));
    revalidatePath('/network');
  });
}

export async function leaveClub() {
  return runAction(async () => {
    await network.leaveClub(await userId());
    revalidatePath('/network');
  });
}

export async function askForIntro(profileId: unknown, note: unknown) {
  return runAction(async () => {
    await network.askForIntro(await userId(), objectId.parse(profileId), noteSchema.parse(note));
    revalidatePath('/network');
  });
}

export async function answerIntro(requestId: unknown, accept: unknown) {
  return runAction(async () => {
    await network.answerIntro(await userId(), objectId.parse(requestId), z.boolean().parse(accept));
    revalidatePath('/network');
  });
}
