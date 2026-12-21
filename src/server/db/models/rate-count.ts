import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

/** How often something happened in one window of time. MongoDB deletes old ones. */
const rateCountSchema = new Schema({
  key: { type: String, required: true, unique: true },
  count: { type: Number, required: true, default: 0 },
  expiresAt: { type: Date, required: true },
});
rateCountSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RateCountDoc = InferSchemaType<typeof rateCountSchema>;
export const RateCount =
  (models.RateCount as Model<RateCountDoc>) ?? model('RateCount', rateCountSchema);
