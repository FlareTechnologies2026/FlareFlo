'use server';

import { revalidatePath } from 'next/cache';
import { runAction } from '@/server/action-result';
import { requireWorkspace } from '@/server/auth/context';
import * as example from '@/server/services/example';

export async function showExample() {
  return runAction(async () => {
    await example.loadExample((await requireWorkspace()).workspace.id);
    revalidatePath('/', 'layout');
  });
}

export async function clearExample() {
  return runAction(async () => {
    await example.clearExample((await requireWorkspace()).workspace.id);
    revalidatePath('/', 'layout');
  });
}
