import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { REPLY_TAGS, tagRank } from '@/lib/replies';

const text = { type: String, default: '' };

/** One answer to an email FlareFlo started. */
const replySchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead' },
    gmailThreadId: { type: String, required: true },
    gmailMessageId: { type: String, required: true },
    fromName: text,
    fromEmail: { type: String, required: true },
    subject: text,
    /** The first lines of what they wrote, at most 500 characters. We don't store whole emails. */
    snippet: text,
    receivedAt: { type: Date, required: true },
    tag: { type: String, enum: [...REPLY_TAGS, null], default: null },
    /** Sort order for `tag`: who to call first. */
    tagRank: { type: Number, default: tagRank(null) },
    taggedByHand: { type: Boolean, default: false },
    crmRecordId: { type: String, default: null },
    crmUrl: text,
    /** Set while we talk to Zoho, so two clicks don't add two leads. */
    crmSavingAt: { type: Date, default: null },
  },
  { timestamps: true },
);
replySchema.index({ workspaceId: 1, gmailThreadId: 1, gmailMessageId: 1 }, { unique: true });
replySchema.index({ workspaceId: 1, tagRank: 1, receivedAt: -1 });

export type ReplyDoc = InferSchemaType<typeof replySchema>;
export const Reply = (models.Reply as Model<ReplyDoc>) ?? model('Reply', replySchema);
