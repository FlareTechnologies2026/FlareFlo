import mongoose from 'mongoose';
import { getEnv } from '@/lib/env';

// Kept on globalThis so Next.js hot reload reuses one connection.
const store = globalThis as typeof globalThis & { __flarefloDb?: Promise<typeof mongoose> };

export function connectDb(): Promise<typeof mongoose> {
  store.__flarefloDb ??= mongoose
    .connect(getEnv().MONGODB_URI, { serverSelectionTimeoutMS: 10_000 })
    .catch((error: unknown) => {
      store.__flarefloDb = undefined; // let the next request try again
      throw error;
    });
  return store.__flarefloDb;
}

export async function disconnectDb(): Promise<void> {
  store.__flarefloDb = undefined;
  await mongoose.disconnect();
}
