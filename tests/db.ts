import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { User } from '@/server/db/models/user';
import type { SessionUser } from '@/server/services/workspaces';

/** Runs the test file against a real, throwaway MongoDB. Transactions need a replica set. */
export function setupTestDb({ transactions = false } = {}) {
  let server: MongoMemoryServer | MongoMemoryReplSet;
  beforeAll(async () => {
    server = transactions
      ? await MongoMemoryReplSet.create({ replSet: { count: 1 } })
      : await MongoMemoryServer.create();
    await mongoose.connect(server.getUri('test'));
    // What `connectDb` returns, so the job queue uses this database too.
    Object.assign(globalThis, { __flarefloDb: Promise.resolve(mongoose) });
  });
  beforeEach(async () => {
    const collections = await mongoose.connection.db!.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await server?.stop();
  });
}

export async function makeUser(name: string): Promise<SessionUser> {
  const email = `${name.toLowerCase().replace(/\W+/g, '.')}@example.com`;
  const user = await User.create({ name, email });
  return { id: String(user._id), name, email };
}
