import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

/** Auth.js owns the `users` collection. We only add `defaultWorkspaceId`. */
const userSchema = new Schema(
  {
    name: String,
    email: { type: String, index: true },
    image: String,
    emailVerified: Date,
    defaultWorkspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
  },
  { collection: 'users' },
);

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User = (models.User as Model<UserDoc>) ?? model('User', userSchema);
