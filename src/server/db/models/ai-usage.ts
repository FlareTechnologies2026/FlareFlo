import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

const aiUsageSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    purpose: { type: String, required: true },
    model: { type: String, required: true },
    inputTokens: { type: Number, required: true },
    outputTokens: { type: Number, required: true },
  },
  { collection: 'ai_usage', timestamps: { createdAt: true, updatedAt: false } },
);
aiUsageSchema.index({ workspaceId: 1, createdAt: 1 });

export type AiUsageDoc = InferSchemaType<typeof aiUsageSchema>;
export const AiUsage = (models.AiUsage as Model<AiUsageDoc>) ?? model('AiUsage', aiUsageSchema);
