'use server';

import { revalidatePath } from 'next/cache';
import { objectId } from '@/lib/ids';
import { runAction } from '@/server/action-result';
import { requireFlareAdmin } from '@/server/auth/context';
import * as network from '@/server/services/network';

export async function freeSeat(seatId: unknown) {
  return runAction(async () => {
    const { user, workspace } = await requireFlareAdmin();
    await network.freeSeat({ workspaceId: workspace.id, userId: user.id }, objectId.parse(seatId));
    revalidatePath('/admin');
  });
}
