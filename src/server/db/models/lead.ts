import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { LEAD_STATUSES } from '@/lib/leads';

const text = { type: String, default: '' };

const leadSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    kind: { type: String, enum: ['customer', 'investor'], required: true },
    source: { type: String, enum: ['apollo', 'manual'], required: true },
    /** Shown to a new founder to explain the app. Never scored, written to or sent. */
    example: { type: Boolean, default: false },
    apolloId: String,
    /** Apollo's search hides last names, so this can be "Tim H." until the email is found. */
    name: { type: String, required: true },
    title: text,
    company: text,
    domain: text,
    location: text,
    linkedinUrl: text,
    email: text,
    /** Apollo's own word, such as "verified". Ours: `manual` (typed in) and `not_found`. */
    emailStatus: text,
    score: {
      type: String,
      enum: ['hot', 'warm', 'cold', 'strong', 'good', 'maybe', null],
      default: null,
    },
    /** Sort order for `score`: best first, unscored last. */
    scoreRank: { type: Number, default: 3 },
    why: text,
    /** Set while the lead waits for a score. */
    scoreRequestedAt: { type: Date, default: null },
    scoreFailed: { type: Boolean, default: false },
    /** Set while Claude writes to this lead, so two jobs can't both do it. */
    writingBatchId: { type: Schema.Types.ObjectId, ref: 'WriteBatch', default: null },
    crmRecordId: String,
    status: { type: String, enum: LEAD_STATUSES, default: 'new', required: true },
  },
  { timestamps: true },
);
// Not `sparse`: a compound sparse index still covers leads with no apolloId, so they would clash.
leadSchema.index(
  { workspaceId: 1, kind: 1, apolloId: 1 },
  { unique: true, partialFilterExpression: { apolloId: { $type: 'string' } } },
);
leadSchema.index({ workspaceId: 1, kind: 1, scoreRank: 1, createdAt: -1, _id: 1 });

export type LeadDoc = InferSchemaType<typeof leadSchema>;
export const Lead = (models.Lead as Model<LeadDoc>) ?? model('Lead', leadSchema);
