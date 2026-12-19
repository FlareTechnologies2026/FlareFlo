import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { SIZES } from '@/lib/icp';

const text = { type: String, default: '' };

const cursorSchema = new Schema(
  { key: { type: String, required: true }, page: { type: Number, required: true } },
  { _id: false },
);

const icpSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, unique: true },
    sell: text,
    industries: [String],
    places: [String],
    sizes: [{ type: String, enum: SIZES }],
    titles: [String],
    problem: text,
    signals: [String],
    proof: text,
    /** Company names we must never contact. */
    exclude: [String],
    bookingUrl: text,
    /** Where the next search continues. `key` stands for its filters: new filters start over. */
    searchCursor: cursorSchema,
  },
  { timestamps: true },
);

export type IcpDoc = InferSchemaType<typeof icpSchema>;
export const Icp = (models.Icp as Model<IcpDoc>) ?? model('Icp', icpSchema);
