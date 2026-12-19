import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

const integrationSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    provider: { type: String, enum: ['apollo', 'gmail', 'zoho'], required: true },
    status: { type: String, enum: ['connected', 'needs_reauth'], required: true },
    /** Output of `encrypt()`. Left out of query results unless asked for with `+encryptedSecret`. */
    encryptedSecret: { type: String, select: false },
    meta: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true },
);

export type IntegrationDoc = InferSchemaType<typeof integrationSchema>;
export const Integration =
  (models.Integration as Model<IntegrationDoc>) ?? model('Integration', integrationSchema);
