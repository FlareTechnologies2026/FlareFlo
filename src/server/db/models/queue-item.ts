import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { KINDS, QUEUE_STATUSES } from '@/lib/queue';

const text = { type: String, default: '' };

/** One message to one person: a LinkedIn note and an email. */
const queueItemSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'WriteBatch', required: true },
    kind: { type: String, enum: KINDS, required: true },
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
    gmailMessageId: String,
    gmailThreadId: String,
    gmailDraftId: String,
    error: String,
  },
  { timestamps: true },
);
queueItemSchema.index({ workspaceId: 1, kind: 1, status: 1, createdAt: -1 });
// A job that runs twice can't write to the same person twice.
queueItemSchema.index({ workspaceId: 1, batchId: 1, leadId: 1 }, { unique: true });
queueItemSchema.index(
  { workspaceId: 1, leadId: 1 },
  { unique: true, partialFilterExpression: { status: 'waiting' }, name: 'one_waiting_per_lead' },
);

export type QueueItemDoc = InferSchemaType<typeof queueItemSchema>;
export const QueueItem =
  (models.QueueItem as Model<QueueItemDoc>) ?? model('QueueItem', queueItemSchema);
