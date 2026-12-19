import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

/** One row per lookup that can cost credits. */
const apolloUsageSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', required: true },
    foundEmail: { type: Boolean, required: true },
    /** Worked out from Apollo's price list. Apollo doesn't report it. */
    credits: { type: Number, required: true },
  },
  { collection: 'apollo_usage', timestamps: { createdAt: true, updatedAt: false } },
);
apolloUsageSchema.index({ workspaceId: 1, createdAt: 1 });

export type ApolloUsageDoc = InferSchemaType<typeof apolloUsageSchema>;
export const ApolloUsage =
  (models.ApolloUsage as Model<ApolloUsageDoc>) ?? model('ApolloUsage', apolloUsageSchema);
