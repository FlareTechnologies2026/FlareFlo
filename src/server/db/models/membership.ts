import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { ROLES } from '@/lib/roles';

const membershipSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ROLES, required: true },
  },
  { timestamps: true },
);
membershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

export type MembershipDoc = InferSchemaType<typeof membershipSchema>;
export const Membership =
  (models.Membership as Model<MembershipDoc>) ?? model('Membership', membershipSchema);
