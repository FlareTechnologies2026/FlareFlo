import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';
import { INVITE_ROLES } from '@/lib/roles';

const inviteSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: INVITE_ROLES, required: true },
    /** SHA-256 of the token. The token itself is only ever in the link. */
    tokenHash: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'revoked'],
      default: 'pending',
      required: true,
    },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

export type InviteDoc = InferSchemaType<typeof inviteSchema>;
export const Invite = (models.Invite as Model<InviteDoc>) ?? model('Invite', inviteSchema);
