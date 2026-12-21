import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

const text = { type: String, default: '' };

/** One card per person, for the whole club. It does not belong to a workspace. */
const founderProfileSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    name: text,
    company: text,
    city: text,
    category: text,
    offer: text,
    ask: text,
    /** Only shown after an accepted request. */
    bookingUrl: text,
    linkedinUrl: text,
    visible: { type: Boolean, default: true },
    /** Copies from the seat, to list and filter. `SeatClaim` decides who holds it. */
    hasSeat: { type: Boolean, default: true },
    cityKey: text,
    categoryKey: text,
  },
  { timestamps: true },
);
founderProfileSchema.index({ hasSeat: 1, visible: 1, createdAt: -1 });

export type FounderProfileDoc = InferSchemaType<typeof founderProfileSchema>;
export const FounderProfile =
  (models.FounderProfile as Model<FounderProfileDoc>) ??
  model('FounderProfile', founderProfileSchema);
