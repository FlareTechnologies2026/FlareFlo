import { model, models, Schema, type InferSchemaType, type Model } from 'mongoose';

/** When the worker last did a job. One document, with the id "worker". */
const heartbeatSchema = new Schema({
  _id: { type: String, required: true },
  at: { type: Date, required: true },
});

export type HeartbeatDoc = InferSchemaType<typeof heartbeatSchema>;
export const Heartbeat =
  (models.Heartbeat as Model<HeartbeatDoc>) ?? model('Heartbeat', heartbeatSchema);
