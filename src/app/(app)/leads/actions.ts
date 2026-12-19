'use server';

import { z } from 'zod';
import { objectId } from '@/lib/ids';
import { leadFilterSchema, newLeadSchema } from '@/lib/leads';
import { runAction } from '@/server/action-result';
import { requireWorkspace } from '@/server/auth/context';
import * as leads from '@/server/services/leads';
import { requestMessages } from '@/server/services/writing';
import { rescore } from '@/server/services/scoring';

const leadIds = z.array(objectId).max(leads.MAX_LEADS);

export async function findBuyers() {
  return runAction(async () => {
    const { workspace } = await requireWorkspace();
    return leads.findBuyers(workspace.id);
  });
}

export async function addLead(input: unknown) {
  return runAction(async () => {
    const { workspace } = await requireWorkspace();
    await leads.addLead(workspace.id, newLeadSchema.parse(input));
  });
}

export async function rescoreLeads(ids: unknown) {
  return runAction(async () => {
    const { workspace } = await requireWorkspace();
    return rescore(workspace.id, leadIds.parse(ids));
  });
}

export async function getHotAndWarm(filter: unknown) {
  return runAction(async () => {
    const { workspace } = await requireWorkspace();
    return leads.hotAndWarmIds(workspace.id, leadFilterSchema.parse(filter));
  });
}

export async function writeMessages(ids: unknown) {
  return runAction(async () => {
    const { user, workspace } = await requireWorkspace();
    return requestMessages({ workspaceId: workspace.id, userId: user.id }, leadIds.parse(ids));
  });
}
