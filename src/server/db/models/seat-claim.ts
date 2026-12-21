import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

/** The two unique indexes are the rule: one founder per seat, and one seat per founder. */
const seatClaimSchema = new Schema({
  seatKey: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  category: { type: String, required: true },
  city: { type: String, required: true },
  claimedAt: { type: Date, required: true },
});

export type SeatClaimDoc = InferSchemaType<typeof seatClaimSchema>;
export const SeatClaim =
  (models.SeatClaim as Model<SeatClaimDoc>) ?? model('SeatClaim', seatClaimSchema);
