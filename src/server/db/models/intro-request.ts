import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { MAX_NOTE } from '@/lib/network';

const introRequestSchema = new Schema(
  {
    fromUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    toUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** Private: only these two people may read it. */
    note: { type: String, required: true, maxlength: MAX_NOTE },
    status: { type: String, enum: ['pending', 'accepted', 'declined'], default: 'pending' },
    respondedAt: { type: Date, default: null },
    /** When the email about it went out. */
    noticeSentAt: { type: Date, default: null },
    /** MongoDB deletes it after this. Accepted requests have none, so they stay. */
    expiresAt: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
introRequestSchema.index(
  { fromUserId: 1, toUserId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
introRequestSchema.index({ toUserId: 1, createdAt: -1 });
introRequestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type IntroRequestDoc = InferSchemaType<typeof introRequestSchema>;
export const IntroRequest =
  (models.IntroRequest as Model<IntroRequestDoc>) ?? model('IntroRequest', introRequestSchema);
