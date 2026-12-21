import { Types } from 'mongoose';
import { AppError } from '@/lib/errors';
import { FITS } from '@/lib/leads';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';

const PEOPLE = [
  {
    name: 'Riya Kapoor',
    title: 'Founder & CEO',
    company: 'Northwind Labs',
    location: 'Austin, United States',
    score: 'hot',
    why: 'Raised a seed round recently and is hiring two sales reps.',
    status: 'queued',
  },
  {
    name: 'Omar Haddad',
    title: 'Co-Founder',
    company: 'Blue Dune Logistics',
    location: 'Dubai, UAE',
    score: 'warm',
    why: 'Team of 40 and growing, but no LinkedIn posts since March.',
    status: 'new',
  },
  {
    name: 'Ananya Iyer',
    title: 'CEO',
    company: 'Ledgerly',
    location: 'Bengaluru, India',
    score: 'warm',
    why: 'Fintech with 25 people; website has no clear next step for buyers.',
    status: 'new',
  },
  {
    name: 'Daniel Brooks',
    title: 'Founder',
    company: 'Pinecrest Analytics',
    location: 'Denver, United States',
    score: 'cold',
    why: 'Right size, but no buying signals yet.',
    status: 'new',
  },
] as const;

const MESSAGE = {
  to: 'riya@example.com',
  linkedinNote:
    'Hi Riya, congrats on the seed round. I work with B2B founders on getting a steady flow of customers, and Northwind caught my eye. Would love to connect.',
  subject: "Northwind's next 20 customers",
  body: `Hi Riya,

Saw that Northwind just raised and is hiring two sales reps. That usually means the next few months are about filling the pipeline fast.

I thought it's best to be direct. I genuinely think we can help you get a steady flow of qualified meetings, and I already have a plan.

Open to a 20-minute call this week?`,
};

const examples = (workspaceId: string) => ({ workspaceId, example: true });

export const hasExample = async (workspaceId: string) =>
  Boolean(await Lead.exists(examples(workspaceId)));

/** Made-up people and one message, for a workspace that has nobody yet. */
export async function loadExample(workspaceId: string) {
  if (await Lead.exists({ workspaceId })) {
    throw new AppError('not_empty', 'You have people on your list already.', 409);
  }
  // Fixed ids per person, so a double click can't load them twice.
  await Promise.all([Lead.init(), QueueItem.init()]);
  const leads = PEOPLE.map((person, i) => ({
    ...person,
    ...examples(workspaceId),
    _id: new Types.ObjectId(),
    apolloId: `example-${i}`,
    kind: 'customer' as const,
    source: 'manual' as const,
    scoreRank: FITS.indexOf(person.score),
  }));
  try {
    await Lead.insertMany(leads);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return; // the other click was first
    throw error;
  }
  await QueueItem.create({
    ...MESSAGE,
    ...examples(workspaceId),
    leadId: leads[0]._id,
    batchId: new Types.ObjectId(),
    kind: 'customer',
  });
}

export async function clearExample(workspaceId: string) {
  await QueueItem.deleteMany(examples(workspaceId));
  await Lead.deleteMany(examples(workspaceId));
}
