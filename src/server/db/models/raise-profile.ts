import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { DEFAULT_INVESTOR_LOCATIONS } from '@/lib/raise';

const text = { type: String, default: '' };

const cursorSchema = new Schema(
  { key: { type: String, required: true }, page: { type: Number, required: true } },
  { _id: false },
);

const raiseProfileSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, unique: true },
    company: text,
    what: text,
    sector: [String],
    stage: text,
    raising: text,
    /** Where the company is. Never used to search: that would hide most funds. */
    basedIn: text,
    investorLocations: { type: [String], default: () => [...DEFAULT_INVESTOR_LOCATIONS] },
    cheque: text,
    investorType: text,
    traction: text,
    /** Where the next search continues. `key` stands for its filters: new filters start over. */
    searchCursor: cursorSchema,
  },
  { timestamps: true },
);

export type RaiseProfileDoc = InferSchemaType<typeof raiseProfileSchema>;
export const RaiseProfile =
  (models.RaiseProfile as Model<RaiseProfileDoc>) ?? model('RaiseProfile', raiseProfileSchema);
