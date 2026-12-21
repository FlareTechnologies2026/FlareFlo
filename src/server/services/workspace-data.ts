import type { Model } from 'mongoose';
import { decrypt } from '@/lib/crypto';
import { AppError, Forbidden, NotFound } from '@/lib/errors';
import type { Role } from '@/lib/roles';
import type { ZohoCentre } from '@/lib/zoho';
import { AiUsage } from '@/server/db/models/ai-usage';
import { ApolloUsage } from '@/server/db/models/apollo-usage';
import { AuditLog } from '@/server/db/models/audit-log';
import { Deck } from '@/server/db/models/deck';
import { DoNotContact } from '@/server/db/models/do-not-contact';
import { FailedJob } from '@/server/db/models/failed-job';
import { FounderProfile } from '@/server/db/models/founder-profile';
import { Icp } from '@/server/db/models/icp';
import { Integration } from '@/server/db/models/integration';
import { IntroRequest } from '@/server/db/models/intro-request';
import { Invite } from '@/server/db/models/invite';
import { Lead } from '@/server/db/models/lead';
import { Membership } from '@/server/db/models/membership';
import { QueueItem } from '@/server/db/models/queue-item';
import { RaiseProfile } from '@/server/db/models/raise-profile';
import { Reply } from '@/server/db/models/reply';
import { User } from '@/server/db/models/user';
import { Workspace } from '@/server/db/models/workspace';
import { WriteBatch } from '@/server/db/models/write-batch';
import { revokeAccess } from '@/server/integrations/google-oauth';
import { deleteDeckFile } from '@/server/integrations/storage';
import { revokeZoho } from '@/server/integrations/zoho';
import { enqueue, getAgenda, type Jobs } from '@/server/jobs/agenda';
import { log } from '@/server/log';
import { reportError } from '@/server/report';
import { audit } from './audit';
import { takeOne } from './rate-limit';
import { listMembers } from './team';

interface Actor {
  workspaceId: string;
  userId: string;
  role: Role;
}

/** Longer than any job takes to notice that its workspace is gone. */
const PURGE_AFTER_MS = 10 * 60_000;

/** Every collection that belongs to a workspace. A test fails when a new model is missing here. */
export const WORKSPACE_DATA = {
  icp: Icp,
  leads: Lead,
  messages: QueueItem,
  replies: Reply,
  writingJobs: WriteBatch,
  raiseProfile: RaiseProfile,
  decks: Deck,
  doNotContact: DoNotContact,
  integrations: Integration,
  invites: Invite,
  members: Membership,
  apolloUsage: ApolloUsage,
  aiUsage: AiUsage,
  auditLog: AuditLog,
  failedJobs: FailedJob,
} as unknown as Record<string, Model<{ workspaceId: string }>>;

function requireOwner(by: Actor) {
  if (by.role !== 'owner')
    throw new Forbidden('Only the founder who owns the workspace can do this.');
}

/** Everything FlareFlo keeps about a workspace, without keys and tokens. Decks are listed, not included. */
export async function exportWorkspace(by: Actor) {
  requireOwner(by);
  const { workspaceId, userId } = by;
  await takeOne({
    key: `export:${workspaceId}`,
    max: 10,
    windowMs: 60 * 60_000,
    message: 'That was a lot of downloads. Try again in an hour.',
  });
  const workspace = await Workspace.findById(workspaceId).lean().orFail();
  const data = Object.fromEntries(
    await Promise.all(
      Object.entries(WORKSPACE_DATA).map(async ([name, model]) => [
        name,
        await model.find({ workspaceId }, '-encryptedSecret -tokenHash -s3Key -__v').lean(),
      ]),
    ),
  );
  const [team, founderCard, introRequests] = await Promise.all([
    listMembers(workspaceId),
    FounderProfile.findOne({ userId }, '-__v').lean(),
    IntroRequest.find({ fromUserId: userId }, 'note createdAt').lean(),
  ]);
  await audit(by, 'data.exported');
  return {
    exportedAt: new Date().toISOString(),
    workspace,
    team,
    ...data,
    yourFounderCard: founderCard,
    yourIntroRequests: introRequests,
  };
}

/** Asks Google and Zoho to end our access. Our copy is deleted whatever they answer. */
async function revokeAll(workspaceId: string) {
  const connected = await Integration.find({ workspaceId }).select('+encryptedSecret').lean();
  const results = await Promise.allSettled(
    connected.map(async ({ provider, encryptedSecret, meta }) => {
      if (!encryptedSecret) return true;
      if (provider === 'gmail') return revokeAccess(decrypt(encryptedSecret));
      if (provider !== 'zoho') return true;
      return revokeZoho((meta as { centre: ZohoCentre }).centre, decrypt(encryptedSecret));
    }),
  );
  return results.every((result) => result.status === 'fulfilled' && result.value);
}

/** Files first: once the records are gone, nobody knows which files to delete. */
async function wipe(workspaceId: string) {
  for (const { s3Key } of await Deck.find({ workspaceId }, 's3Key').lean()) {
    await deleteDeckFile(s3Key);
  }
  const agenda = await getAgenda();
  await agenda.cancel({ data: { workspaceId } }).catch((error: unknown) => {
    reportError('Could not cancel the jobs of a deleted workspace', error);
  });
  // Members last: if something fails halfway, the owner can still get in and try again.
  const { members, ...rest } = WORKSPACE_DATA;
  await Promise.all(Object.values(rest).map((model) => model.deleteMany({ workspaceId })));
  await members.deleteMany({ workspaceId });
}

/**
 * Deletes a workspace for good. Works for the owner only, who has to type its name. People keep their
 * account and their card in the founders' club, because those are theirs.
 */
export async function deleteWorkspace(by: Actor, typedName: string) {
  requireOwner(by);
  const { workspaceId } = by;
  const workspace = await Workspace.findById(workspaceId, 'name').lean();
  if (!workspace) throw new NotFound('This workspace is gone already.');
  if (typedName.trim() !== workspace.name.trim()) {
    throw new AppError('wrong_name', 'Type the name of the workspace exactly.');
  }
  // No email may leave while we clean up.
  await Workspace.updateOne({ _id: workspaceId }, { 'delivery.paused': true });
  const revoked = await revokeAll(workspaceId);
  await wipe(workspaceId);
  await User.updateMany({ defaultWorkspaceId: workspaceId }, { $unset: { defaultWorkspaceId: 1 } });
  await Workspace.deleteOne({ _id: workspaceId });
  const later = new Date(Date.now() + PURGE_AFTER_MS);
  await enqueue('purge-workspace', { workspaceId }, later).catch((error: unknown) => {
    reportError('Could not plan the last clean-up', error, { workspaceId });
  });
  log.info({ workspaceId, revoked }, 'Workspace deleted');
  return { revoked };
}

/** Job: a job that was running during the deletion can have saved something after it. */
export async function purgeWorkspace({ workspaceId }: Jobs['purge-workspace']) {
  if (await Workspace.exists({ _id: workspaceId })) return;
  await wipe(workspaceId);
}
