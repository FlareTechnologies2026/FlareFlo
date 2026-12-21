import { describeError, log } from '@/server/log';
import { decrypt, encrypt } from '@/lib/crypto';
import { AppError, NotFound } from '@/lib/errors';
import { ZOHO_CENTRES, type ZohoCentre } from '@/lib/zoho';
import { Integration } from '@/server/db/models/integration';
import { Lead } from '@/server/db/models/lead';
import { Reply } from '@/server/db/models/reply';
import { Workspace } from '@/server/db/models/workspace';
import {
  createLead,
  exchangeZohoCode,
  findLeadByEmail,
  revokeZoho,
  type ZohoMeta,
} from '@/server/integrations/zoho';
import { audit } from './audit';

type Actor = { workspaceId: string; userId: string };

const SAVE_TIMEOUT_MS = 2 * 60_000;

// ---------- Connecting ----------

export async function connectZoho(by: Actor, centre: ZohoCentre, code: string) {
  const { refreshToken, apiDomain } = await exchangeZohoCode(centre, code);
  if (!refreshToken || !apiDomain) {
    throw new AppError('zoho_unfinished', 'Zoho did not finish connecting.');
  }
  const meta: ZohoMeta = { centre, apiDomain };
  await Integration.init(); // the unique index must exist first
  const save = () =>
    Integration.updateOne(
      { workspaceId: by.workspaceId, provider: 'zoho' },
      { userId: by.userId, status: 'connected', encryptedSecret: encrypt(refreshToken), meta },
      { upsert: true },
    );
  await save().catch((error: { code?: number }) => {
    if (error.code === 11000) return save(); // someone else connected at the same moment
    throw error;
  });
  await audit(by, 'integration.connected', { provider: 'zoho' });
}

export async function disconnectZoho(by: Actor) {
  const doc = await Integration.findOneAndDelete({ workspaceId: by.workspaceId, provider: 'zoho' })
    .select('+encryptedSecret')
    .lean();
  if (!doc) return { revoked: true };
  await audit(by, 'integration.disconnected', { provider: 'zoho' });
  const { centre } = doc.meta as ZohoMeta;
  return {
    revoked: !doc.encryptedSecret || (await revokeZoho(centre, decrypt(doc.encryptedSecret))),
  };
}

export async function setAutoSave(by: Actor, on: boolean) {
  await Workspace.updateOne({ _id: by.workspaceId }, { 'settings.autoSaveToZoho': on });
  await audit(by, 'settings.updated', { autoSaveToZoho: on });
}

// ---------- Saving people ----------

/** Zoho needs a last name. With one word, that word is it. */
export function splitName(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { firstName: '', lastName: words[0] ?? 'Unknown' };
  return { firstName: words[0], lastName: words.slice(1).join(' ') };
}

const recordUrl = (centre: ZohoCentre, id: string) =>
  `https://${ZOHO_CENTRES[centre].crm}/crm/tab/Leads/${id}`;

/** Saves whoever answered to Zoho CRM, once. Returns the link to their record. */
export async function saveToZoho(workspaceId: string, replyId: string) {
  const own = { _id: replyId, workspaceId };
  // Two clicks at once must not add two leads.
  const reply = await Reply.findOneAndUpdate(
    {
      ...own,
      crmRecordId: null,
      $or: [
        { crmSavingAt: null },
        { crmSavingAt: { $lt: new Date(Date.now() - SAVE_TIMEOUT_MS) } },
      ],
    },
    { crmSavingAt: new Date() },
  ).lean();
  if (!reply) {
    const current = await Reply.findOne(own).lean();
    if (!current) throw new NotFound('We could not find that reply.');
    if (current.crmRecordId) return { url: current.crmUrl };
    throw new AppError('busy', 'This person is being saved already.', 409);
  }
  try {
    const [lead, integration, sibling] = await Promise.all([
      Lead.findOne({ _id: reply.leadId, workspaceId }).lean(),
      Integration.findOne({ workspaceId, provider: 'zoho' }, 'meta').lean(),
      // Zoho's search lags behind, so a second reply from them may not find the record yet.
      Reply.findOne({ workspaceId, fromEmail: reply.fromEmail, crmRecordId: { $type: 'string' } }),
    ]);
    // Someone else can answer for the person we wrote to. Then save that person, not the lead.
    const isLead = !lead?.email || lead.email === reply.fromEmail;
    const email = reply.fromEmail;
    const id =
      sibling?.crmRecordId ??
      (await findLeadByEmail(workspaceId, email)) ??
      (await createLead(workspaceId, {
        ...splitName((isLead && lead?.name) || reply.fromName || email.split('@')[0]),
        company: lead?.company || email.split('@')[1] || 'Unknown',
        email,
        designation: isLead ? (lead?.title ?? '') : '',
        description: `Added from FlareFlo. They replied (${reply.tag ?? 'no tag yet'}) to "${reply.subject}": ${reply.snippet}`,
      }));
    const url = sibling?.crmUrl || recordUrl((integration?.meta as ZohoMeta).centre, id);
    await Reply.updateOne(own, { crmRecordId: id, crmUrl: url });
    if (isLead) await Lead.updateOne({ _id: reply.leadId, workspaceId }, { crmRecordId: id });
    return { url };
  } finally {
    await Reply.updateOne(own, { crmSavingAt: null });
  }
}

/** For "Add interested replies by itself". A problem in Zoho must not stop reply tracking. */
export async function saveIfInterested(workspaceId: string, replyId: string) {
  const [workspace, connected] = await Promise.all([
    Workspace.findById(workspaceId, 'settings.autoSaveToZoho').lean(),
    Integration.exists({ workspaceId, provider: 'zoho', status: 'connected' }),
  ]);
  if (!workspace?.settings.autoSaveToZoho || !connected) return;
  await saveToZoho(workspaceId, replyId).catch((error: unknown) =>
    log.error({ error: describeError(error) }, 'Could not add a reply to Zoho'),
  );
}
