import { DEFAULT_INVESTOR_LOCATIONS, type RaiseForm, type RaisePatch } from '@/lib/raise';
import type { RaiseFacts } from '@/server/ai/prompts/raise-facts';
import { Deck } from '@/server/db/models/deck';
import { RaiseProfile } from '@/server/db/models/raise-profile';

export async function getRaiseForm(workspaceId: string): Promise<RaiseForm> {
  const profile = await RaiseProfile.findOne({ workspaceId }).lean();
  const locations = profile?.investorLocations ?? DEFAULT_INVESTOR_LOCATIONS;
  return {
    company: profile?.company ?? '',
    what: profile?.what ?? '',
    sector: profile?.sector.join(', ') ?? '',
    stage: profile?.stage ?? '',
    raising: profile?.raising ?? '',
    basedIn: profile?.basedIn ?? '',
    investorLocations: locations.join(', '),
    cheque: profile?.cheque ?? '',
    investorType: profile?.investorType ?? '',
    traction: profile?.traction ?? '',
  };
}

/** Saves only the given answers, so two open tabs don't wipe each other's other answers. */
export async function saveRaise(workspaceId: string, patch: RaisePatch) {
  const save = () =>
    RaiseProfile.updateOne(
      { workspaceId },
      { $set: patch },
      { upsert: true, setDefaultsOnInsert: true },
    );
  await RaiseProfile.init();
  await save().catch((error: { code?: number }) => {
    if (error.code === 11000) return save(); // another tab created it first
    throw error;
  });
}

/** Everything a prompt may know about the raise, and what Claude said about the newest deck. */
export async function getRaiseFacts(
  workspaceId: string,
): Promise<{ profile: RaiseFacts; verdict: string }> {
  const [profile, deck] = await Promise.all([
    RaiseProfile.findOne({ workspaceId }).lean(),
    Deck.findOne({ workspaceId, feedback: { $ne: null } }, 'feedback.oneLine')
      .sort({ version: -1 })
      .lean(),
  ]);
  return {
    profile: {
      company: profile?.company ?? '',
      what: profile?.what ?? '',
      sector: profile?.sector ?? [],
      stage: profile?.stage ?? '',
      raising: profile?.raising ?? '',
      basedIn: profile?.basedIn ?? '',
      cheque: profile?.cheque ?? '',
      investorType: profile?.investorType ?? '',
      traction: profile?.traction ?? '',
    },
    verdict: deck?.feedback?.oneLine ?? '',
  };
}
