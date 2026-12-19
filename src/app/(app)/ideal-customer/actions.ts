'use server';

import { z } from 'zod';
import { icpPatchSchema } from '@/lib/icp';
import { runAction } from '@/server/action-result';
import { requireWorkspace } from '@/server/auth/context';
import { draftIcp, saveIcp } from '@/server/services/icp';

export async function saveAnswers(input: unknown) {
  return runAction(async () => {
    const { workspace } = await requireWorkspace();
    await saveIcp(workspace.id, icpPatchSchema.parse(input));
  });
}

const sellSchema = z
  .string()
  .trim()
  .min(1, 'Write one sentence about what you sell first.')
  .max(1000, 'Keep your first answer under 1,000 characters.');

export async function suggestAnswers(sell: unknown) {
  return runAction(async () => {
    const { workspace } = await requireWorkspace();
    return draftIcp(workspace.id, sellSchema.parse(sell));
  });
}
