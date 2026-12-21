'use server';

import { revalidatePath } from 'next/cache';
import { objectId } from '@/lib/ids';
import { runAction } from '@/server/action-result';
import { requireFlareAdmin } from '@/server/auth/context';
import { retryJob as retry } from '@/server/services/failed-jobs';
import * as network from '@/server/services/network';

export async function freeSeat(seatId: unknown) {
  return runAction(async () => {
    const { user, workspace } = await requireFlareAdmin();
    await network.freeSeat({ workspaceId: workspace.id, userId: user.id }, objectId.parse(seatId));
    revalidatePath('/admin');
  });
}

export async function retryJob(jobId: unknown) {
  return runAction(async () => {
    const { user, workspace } = await requireFlareAdmin();
    await retry({ workspaceId: workspace.id, userId: user.id }, objectId.parse(jobId));
    revalidatePath('/admin');
  });
}
