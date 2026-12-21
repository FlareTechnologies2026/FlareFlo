'use server';

import { z } from 'zod';
import { objectId } from '@/lib/ids';
import { raisePatchSchema } from '@/lib/raise';
import { runAction } from '@/server/action-result';
import { requireWorkspace } from '@/server/auth/context';
import * as decks from '@/server/services/decks';
import * as investors from '@/server/services/investors';
import { MAX_LEADS } from '@/server/services/leads';
import { saveRaise } from '@/server/services/raise-profile';
import { rescore } from '@/server/services/scoring';
import { requestMessages } from '@/server/services/writing';

const investorIds = z.array(objectId).max(MAX_LEADS);

async function actor() {
  const { user, workspace } = await requireWorkspace();
  return { workspaceId: workspace.id, userId: user.id };
}

export async function saveRaiseAnswers(input: unknown) {
  return runAction(async () =>
    saveRaise((await actor()).workspaceId, raisePatchSchema.parse(input)),
  );
}

export async function checkDeck(deckId: unknown) {
  return runAction(async () => decks.reviewDeck(await actor(), objectId.parse(deckId)));
}

export async function findInvestors() {
  return runAction(async () => investors.findInvestors((await actor()).workspaceId));
}

export async function rateInvestors(ids: unknown) {
  return runAction(async () =>
    rescore((await actor()).workspaceId, investorIds.parse(ids), 'investor'),
  );
}

export async function writeInvestorEmails(ids: unknown) {
  return runAction(async () => requestMessages(await actor(), investorIds.parse(ids), 'investor'));
}
