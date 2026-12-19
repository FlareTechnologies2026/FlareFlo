import type { IcpDraft, IcpForm, IcpPatch, Size } from '@/lib/icp';
import * as icpDraft from '@/server/ai/prompts/icpDraft';
import { Icp } from '@/server/db/models/icp';
import { generateJson } from '@/server/integrations/anthropic';

export async function getIcpForm(workspaceId: string): Promise<IcpForm> {
  const icp = await Icp.findOne({ workspaceId }).lean();
  const signals = icp?.signals ?? [];
  return {
    sell: icp?.sell ?? '',
    industries: icp?.industries.join(', ') ?? '',
    places: icp?.places.join(', ') ?? '',
    sizes: (icp?.sizes ?? []) as Size[],
    titles: icp?.titles.join(', ') ?? '',
    problem: icp?.problem ?? '',
    // A lone signal with a comma gets a semicolon, so it is still one signal when read back.
    signals:
      signals.length === 1 && signals[0].includes(',') ? `${signals[0]};` : signals.join('; '),
    proof: icp?.proof ?? '',
    exclude: icp?.exclude.join(', ') ?? '',
    bookingUrl: icp?.bookingUrl ?? '',
  };
}

/** Saves only the given answers, so two open tabs don't wipe each other's other answers. */
export async function saveIcp(workspaceId: string, patch: IcpPatch) {
  const save = () => Icp.updateOne({ workspaceId }, { $set: patch }, { upsert: true });
  await Icp.init();
  await save().catch((error: { code?: number }) => {
    if (error.code === 11000) return save(); // another tab created it first
    throw error;
  });
}

const firstFour = (text: string, separator: string) =>
  text
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 4)
    .join(`${separator} `);

export async function draftIcp(workspaceId: string, sell: string): Promise<IcpDraft> {
  const draft = await generateJson({
    workspaceId,
    purpose: 'icp_draft',
    ...icpDraft.build({ sell }),
    schema: icpDraft.schema,
  });
  return {
    industries: firstFour(draft.industries, ','),
    places: firstFour(draft.places, ','),
    titles: firstFour(draft.titles, ','),
    problem: draft.problem.trim(),
    signals: firstFour(draft.signals, ';'),
  };
}
