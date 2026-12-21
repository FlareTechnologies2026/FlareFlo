import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

const KEEP_DAYS = 30;

/** A background job that has no tries left. `data` holds ids only. */
const failedJobSchema = new Schema(
  {
    name: { type: String, required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
    data: { type: Schema.Types.Mixed, required: true },
    code: { type: String, required: true },
    retriedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
failedJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 24 * 60 * 60 });

export type FailedJobDoc = InferSchemaType<typeof failedJobSchema>;
export const FailedJob =
  (models.FailedJob as Model<FailedJobDoc>) ?? model('FailedJob', failedJobSchema);
