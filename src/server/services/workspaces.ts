import type { Role } from '@/lib/roles';
import type { SettingsInput } from '@/lib/settings-schema';
import { NotFound } from '@/lib/errors';
import { Membership } from '@/server/db/models/membership';
import { User } from '@/server/db/models/user';
import { Workspace } from '@/server/db/models/workspace';
import { audit } from './audit';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  image?: string;
}

const firstName = (user: SessionUser) =>
  user.name.trim().split(/\s+/)[0] || user.email.split('@')[0] || 'My';

async function createInitialWorkspace(user: SessionUser) {
  await Promise.all([Workspace.init(), Membership.init()]); // unique indexes must exist first
  const create = () =>
    Workspace.findOneAndUpdate(
      { ownerId: user.id, isInitial: true },
      {
        $setOnInsert: {
          name: `${firstName(user)}'s workspace`,
          settings: { senderName: firstName(user) },
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).orFail();
  // A parallel request can win the insert. The second try then finds its workspace.
  const workspace = await create().catch((e: { code?: number }) => {
    if (e.code === 11000) return create();
    throw e;
  });
  await Membership.updateOne(
    { workspaceId: workspace._id, userId: user.id },
    { $setOnInsert: { role: 'owner' } },
    { upsert: true },
  );
  return workspace._id;
}

/** Finds the user's current workspace. Makes one if they don't belong to any yet. */
export async function resolveWorkspace(user: SessionUser) {
  const account = await User.findById(user.id, 'defaultWorkspaceId').lean();
  const current =
    (account?.defaultWorkspaceId &&
      (await Membership.findOne({
        userId: user.id,
        workspaceId: account.defaultWorkspaceId,
      }).lean())) ||
    (await Membership.findOne({ userId: user.id }).sort({ createdAt: 1 }).lean());

  const workspaceId = current?.workspaceId ?? (await createInitialWorkspace(user));
  if (!account?.defaultWorkspaceId?.equals(workspaceId)) {
    await User.updateOne({ _id: user.id }, { defaultWorkspaceId: workspaceId });
  }

  const workspace = await Workspace.findById(workspaceId).lean();
  if (!workspace) throw new NotFound('We could not find your workspace.');
  const { senderName, bookingUrl, onApprove, customerReviewMode, investorReviewMode } =
    workspace.settings;
  return {
    role: (current?.role ?? 'owner') as Role,
    workspace: {
      id: String(workspace._id),
      name: workspace.name,
      ownerId: String(workspace.ownerId),
      settings: {
        senderName,
        bookingUrl,
        onApprove,
        customerReviewMode,
        investorReviewMode,
        dailySendCap: workspace.settings.dailySendCap,
        emailFooter: workspace.settings.emailFooter,
        autoSaveToZoho: workspace.settings.autoSaveToZoho ?? false,
      },
    },
  };
}

export type CurrentWorkspace = Awaited<ReturnType<typeof resolveWorkspace>>['workspace'];

export async function updateSettings(
  by: { workspaceId: string; userId: string },
  { name, ...settings }: SettingsInput,
) {
  const changes = Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [`settings.${key}`, value]),
  );
  const result = await Workspace.updateOne({ _id: by.workspaceId }, { $set: { name, ...changes } });
  if (!result.matchedCount) throw new NotFound();
  await audit(by, 'settings.updated', { name, ...settings });
}
