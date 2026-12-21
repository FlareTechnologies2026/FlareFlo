import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

/** One address or one whole domain this workspace must never write to. */
const doNotContactSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    email: String,
    domain: String,
    reason: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
for (const field of ['email', 'domain'] as const) {
  doNotContactSchema.index(
    { workspaceId: 1, [field]: 1 },
    { unique: true, partialFilterExpression: { [field]: { $type: 'string' } } },
  );
}

export type DoNotContactDoc = InferSchemaType<typeof doNotContactSchema>;
export const DoNotContact =
  (models.DoNotContact as Model<DoNotContactDoc>) ?? model('DoNotContact', doNotContactSchema);
