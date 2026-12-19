import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { KINDS } from '@/lib/queue';

/** One press of "Write messages". The page reads its progress from here. */
const writeBatchSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: KINDS, required: true },
    total: { type: Number, required: true },
    status: { type: String, enum: ['running', 'done', 'failed'], default: 'running' },
    /** Why it failed, in words we can show. */
    error: { type: String, default: '' },
  },
  { timestamps: true },
);
writeBatchSchema.index({ workspaceId: 1, userId: 1, kind: 1, createdAt: -1 });

export type WriteBatchDoc = InferSchemaType<typeof writeBatchSchema>;
export const WriteBatch =
  (models.WriteBatch as Model<WriteBatchDoc>) ?? model('WriteBatch', writeBatchSchema);
