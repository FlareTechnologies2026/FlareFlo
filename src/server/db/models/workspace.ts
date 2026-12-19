import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { REVIEW_MODES } from '@/lib/queue';

const settingsSchema = new Schema(
  {
    senderName: { type: String, default: '' },
    bookingUrl: { type: String, default: '' },
    onApprove: { type: String, enum: ['draft', 'send'], default: 'draft', required: true },
    customerReviewMode: { type: String, enum: REVIEW_MODES, default: 'review', required: true },
    investorReviewMode: { type: String, enum: REVIEW_MODES, default: 'review', required: true },
    dailySendCap: { type: Number, default: 50, required: true },
    emailFooter: { type: String, default: '' },
  },
  { _id: false },
);

const count = { type: Number, default: 0 };
const countsSchema = new Schema({ customer: count, investor: count }, { _id: false });

const workspaceSchema = new Schema(
  {
    name: { type: String, required: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** True for the workspace made at first sign-in. */
    isInitial: Boolean,
    /** Approvals per kind since its review mode last changed. */
    approvalCounts: { type: countsSchema, default: () => ({}) },
    /** Email addresses and domains we must never write to. Phase 6 fills it from replies. */
    doNotContact: { type: [String], default: [] },
    settings: { type: settingsSchema, default: () => ({}), required: true },
  },
  { timestamps: true },
);
// Two requests racing at first sign-in can't create two workspaces.
workspaceSchema.index(
  { ownerId: 1 },
  { unique: true, partialFilterExpression: { isInitial: true }, name: 'one_initial_per_owner' },
);

export type WorkspaceDoc = InferSchemaType<typeof workspaceSchema>;
export const Workspace =
  (models.Workspace as Model<WorkspaceDoc>) ?? model('Workspace', workspaceSchema);
