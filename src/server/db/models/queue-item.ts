import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { KINDS, ON_APPROVE, QUEUE_STATUSES } from '@/lib/queue';

const text = { type: String, default: '' };

/** One message to one person: a LinkedIn note and an email. */
const queueItemSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'WriteBatch', required: true },
    kind: { type: String, enum: KINDS, required: true },
    /** Shown to a new founder to explain the app. It can never be sent. */
    example: { type: Boolean, default: false },
    linkedinNote: text,
    subject: text,
    body: text,
    to: text,
    status: { type: String, enum: QUEUE_STATUSES, default: 'waiting', required: true },
    /** Set while we ask Apollo, so two clicks don't cost two credits. */
    findingEmailAt: { type: Date, default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    /** Which button approved it. */
    approvedVia: { type: String, enum: ['single', 'selected', 'first10', 'auto'] },
    /** Draft or send, fixed when it is approved. Empty means on hold: the worker leaves it alone. */
    onApprove: { type: String, enum: [...ON_APPROVE, null], default: null },
    /** Whose Gmail it goes out from. */
    mailboxUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    queuedAt: Date,
    attempts: { type: Number, default: 0 },
    /** Don't try again before this moment. */
    deliverAfter: { type: Date, default: null },
    sendingAt: Date,
    /** Set when a send starts and cleared if it surely didn't go out. Counts towards the daily limit. */
    countedAt: { type: Date, default: null },
    deliveredAt: Date,
    viewUrl: text,
    /** True when we can't tell whether Gmail got it. */
    unsure: { type: Boolean, default: false },
    /** When we last looked for an answer to it. */
    replyCheckedAt: { type: Date, default: null },
    gmailMessageId: String,
    gmailThreadId: String,
    gmailDraftId: String,
    error: text,
  },
  { timestamps: true },
);
queueItemSchema.index({ workspaceId: 1, kind: 1, status: 1, createdAt: -1 });
queueItemSchema.index({ status: 1, onApprove: 1, workspaceId: 1, queuedAt: 1 });
queueItemSchema.index({ workspaceId: 1, countedAt: 1 });
queueItemSchema.index({ workspaceId: 1, mailboxUserId: 1, status: 1, deliveredAt: -1 });
queueItemSchema.index({ workspaceId: 1, gmailThreadId: 1 });
// A job that runs twice can't write to the same person twice.
queueItemSchema.index({ workspaceId: 1, batchId: 1, leadId: 1 }, { unique: true });
queueItemSchema.index(
  { workspaceId: 1, leadId: 1 },
  { unique: true, partialFilterExpression: { status: 'waiting' }, name: 'one_waiting_per_lead' },
);

export type QueueItemDoc = InferSchemaType<typeof queueItemSchema>;
export const QueueItem =
  (models.QueueItem as Model<QueueItemDoc>) ?? model('QueueItem', queueItemSchema);
