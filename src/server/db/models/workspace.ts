import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { ON_APPROVE, REVIEW_MODES } from '@/lib/queue';

const settingsSchema = new Schema(
  {
    senderName: { type: String, default: '' },
    bookingUrl: { type: String, default: '' },
    onApprove: { type: String, enum: ON_APPROVE, default: 'draft', required: true },
    customerReviewMode: { type: String, enum: REVIEW_MODES, default: 'review', required: true },
    investorReviewMode: { type: String, enum: REVIEW_MODES, default: 'review', required: true },
    dailySendCap: { type: Number, default: 50, required: true },
    emailFooter: { type: String, default: '' },
    /** Whose Gmail sends. The owner's when empty. */
    /** Add people who reply with interest to Zoho CRM without asking. */
    autoSaveToZoho: { type: Boolean, default: false },
    mailboxUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false },
);

const count = { type: Number, default: 0 };
const countsSchema = new Schema({ customer: count, investor: count }, { _id: false });

const deliverySchema = new Schema(
  {
    paused: { type: Boolean, default: false },
    /** The next email can go out from this moment on. */
    nextSendAt: { type: Date, default: null },
    /** When the current row of sends began, for "Sending 4 of 12". */
    runStartedAt: { type: Date, default: null },
  },
  { _id: false },
);

const replyCheckSchema = new Schema(
  {
    /** Set by "Check now" until the check is done. */
    requestedAt: { type: Date, default: null },
    checkedAt: { type: Date, default: null },
    error: { type: String, default: '' },
  },
  { _id: false },
);

const workspaceSchema = new Schema(
  {
    name: { type: String, required: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** True for the workspace made at first sign-in. */
    isInitial: Boolean,
    /** Approvals per kind since its review mode last changed. */
    approvalCounts: { type: countsSchema, default: () => ({}) },
    delivery: { type: deliverySchema, default: () => ({}) },
    replyCheck: { type: replyCheckSchema, default: () => ({}) },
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
