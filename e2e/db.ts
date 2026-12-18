import { randomUUID } from 'node:crypto';
import type { BrowserContext } from '@playwright/test';
import { MongoClient, ObjectId } from 'mongodb';

export const MONGO_PORT = 27099;
export const MONGODB_URI = `mongodb://127.0.0.1:${MONGO_PORT}/e2e`;

const client = new MongoClient(MONGODB_URI);
export const db = () => client.db();
export const closeDb = () => client.close();

/** Stands in for Google: stores a user and session the way Auth.js does, then sets the cookie. */
export async function signInAs(context: BrowserContext, name: string) {
  const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
  const userId = new ObjectId();
  const sessionToken = randomUUID();
  await db().collection('users').insertOne({ _id: userId, name, email, emailVerified: null });
  await db()
    .collection('sessions')
    .insertOne({ sessionToken, userId, expires: new Date(Date.now() + 3_600_000) });
  await context.addCookies([
    { name: 'authjs.session-token', value: sessionToken, domain: 'localhost', path: '/' },
  ]);
  return { email, userId };
}
