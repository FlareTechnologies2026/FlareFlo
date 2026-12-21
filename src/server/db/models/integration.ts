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

// One Apollo account per workspace, even if two people connect at the same moment.
integrationSchema.index(
  { workspaceId: 1, provider: 1 },
  { unique: true, partialFilterExpression: { provider: 'apollo' }, name: 'one_apollo' },
);

// And one Zoho CRM.
integrationSchema.index(
  { workspaceId: 1, provider: 1 },
  { unique: true, partialFilterExpression: { provider: 'zoho' }, name: 'one_zoho' },
);
// Gmail is connected per person.
integrationSchema.index(
  { workspaceId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { provider: 'gmail' }, name: 'one_gmail_per_person' },
);

export type IntegrationDoc = InferSchemaType<typeof integrationSchema>;
export const Integration =
  (models.Integration as Model<IntegrationDoc>) ?? model('Integration', integrationSchema);
