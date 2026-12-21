import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

const feedbackSchema = new Schema(
  {
    score: { type: Number, required: true },
    oneLine: { type: String, required: true },
    strengths: [String],
    fixes: [String],
  },
  { _id: false },
);

/** One uploaded pitch deck. Each upload is a new version, and old ones stay. */
const deckSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    version: { type: Number, required: true },
    fileName: { type: String, required: true },
    size: { type: Number, required: true },
    /** Where the file is in S3. Never sent to the browser. */
    s3Key: { type: String, required: true },
    pages: { type: Number, required: true },
    /** What we read in it. Left out of query results unless asked for with `+text`. */
    text: { type: String, required: true, select: false },
    feedback: { type: feedbackSchema, default: null },
    /** Set while Claude reads it, so two clicks don't ask twice. */
    reviewingAt: { type: Date, default: null },
  },
  { timestamps: true },
);
deckSchema.index({ workspaceId: 1, version: -1 }, { unique: true });

export type DeckDoc = InferSchemaType<typeof deckSchema>;
export const Deck = (models.Deck as Model<DeckDoc>) ?? model('Deck', deckSchema);
