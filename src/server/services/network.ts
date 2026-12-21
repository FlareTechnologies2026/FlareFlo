import { reportError } from '@/server/report';
import { log } from '@/server/log';
import mongoose, { Types, type QueryFilter } from 'mongoose';
import { AppError, NotFound } from '@/lib/errors';
import { getEnv } from '@/lib/env';
import {
  FOUNDERS_PER_PAGE,
  makeSeatKey,
  normalise,
  type ContactLinks,
  type FounderCard,
  type FounderFilter,
  type IntroView,
  type MyCard,
  type ProfileInput,
} from '@/lib/network';
import { FAST } from '@/server/ai/models';
import * as seatAlternatives from '@/server/ai/prompts/seatAlternatives';
import { oneLine, removeLinks } from '@/server/ai/text';
import { FounderProfile, type FounderProfileDoc } from '@/server/db/models/founder-profile';
import { Icp } from '@/server/db/models/icp';
import { IntroRequest, type IntroRequestDoc } from '@/server/db/models/intro-request';
import { RaiseProfile } from '@/server/db/models/raise-profile';
import { SeatClaim } from '@/server/db/models/seat-claim';
import { User } from '@/server/db/models/user';
import { generateJson } from '@/server/integrations/anthropic';
import { sendNotice } from '@/server/integrations/ses';
import { enqueue, type Jobs } from '@/server/jobs/agenda';
import { audit } from './audit';
import { takeOne } from './rate-limit';

/**
 * The founders' club spans all workspaces, so nothing here is filtered by workspace. Every function
 * takes the id of the signed-in user instead, and decides what that person may see.
 */

const DAY_MS = 24 * 60 * 60_000;
const EXPIRES_AFTER_MS = 30 * DAY_MS;
const REQUESTS_PER_DAY = 10;
const MAX_REQUESTS_SHOWN = 50;

type Duplicate = { code?: number; keyPattern?: Record<string, number> };
type ProfileRow = FounderProfileDoc & { _id: Types.ObjectId };

const stillOpen = () => ({ expiresAt: { $gt: new Date() } });

const linksOf = ({ bookingUrl, linkedinUrl }: ProfileRow): ContactLinks => ({
  bookingUrl,
  linkedinUrl,
});

async function requireSeat(userId: string) {
  const [profile, seat] = await Promise.all([
    FounderProfile.findOne({ userId }).lean(),
    SeatClaim.exists({ userId }),
  ]);
  if (!profile || !seat) {
    throw new AppError('no_seat', 'Join the club first, then you can meet founders.', 403);
  }
  return profile;
}

export async function getMyCard(userId: string): Promise<MyCard | null> {
  const [profile, seat] = await Promise.all([
    FounderProfile.findOne({ userId }).lean(),
    SeatClaim.exists({ userId }),
  ]);
  if (!profile) return null;
  const { name, company, city, category, offer, ask, bookingUrl, linkedinUrl, visible } = profile;
  return {
    ...{ name, company, city, category, offer, ask, bookingUrl, linkedinUrl, visible },
    hasSeat: Boolean(seat),
  };
}

/** Joins the club or changes the card. The seat and the card change together, or not at all. */
export async function saveCard(userId: string, input: ProfileInput): Promise<void> {
  // The unique indexes are what makes a seat exclusive, so they must exist first.
  await Promise.all([SeatClaim.init(), FounderProfile.init()]);
  const { category, city } = input;
  const seatKey = makeSeatKey(category, city);
  const save = () =>
    mongoose.connection.transaction(async (session) => {
      const seat = await SeatClaim.findOne({ userId }).session(session).lean();
      await SeatClaim.updateOne(
        { userId },
        {
          $set: {
            ...{ seatKey, category, city },
            ...(seat?.seatKey !== seatKey && { claimedAt: new Date() }),
          },
        },
        { upsert: true, session },
      );
      await FounderProfile.updateOne(
        { userId },
        {
          $set: {
            ...input,
            hasSeat: true,
            cityKey: normalise(city),
            categoryKey: normalise(category),
          },
        },
        { upsert: true, setDefaultsOnInsert: true, session },
      );
    });
  try {
    await save().catch((error: Duplicate) => {
      // The same person saved twice at the same moment.
      if (error.code === 11000 && error.keyPattern?.userId) return save();
      throw error;
    });
  } catch (error) {
    if ((error as Duplicate).code !== 11000) throw error;
    throw new AppError(
      'seat_taken',
      `The '${category}' seat in ${city} is taken. Pick a more specific category.`,
      409,
    );
  }
}

/** Up to 3 free, more specific categories. Empty when Claude can't help. */
export async function suggestSeats(
  by: { workspaceId: string },
  input: { category: string; city: string; company: string; offer: string },
): Promise<string[]> {
  const { workspaceId } = by;
  const { category, city, company, offer } = input;
  const [raise, icp] = await Promise.all([
    RaiseProfile.findOne({ workspaceId }, 'what').lean(),
    Icp.findOne({ workspaceId }, 'sell').lean(),
  ]);
  const description = [raise?.what, icp?.sell, offer].filter(Boolean).join('\n').slice(0, 2000);
  const answer = await generateJson({
    workspaceId,
    purpose: 'seat_alternatives',
    ...seatAlternatives.build({ category, city, company, description }),
    schema: seatAlternatives.schema,
    model: FAST,
  });
  const ideas = seatAlternatives.tidy(answer, category);
  const taken = await SeatClaim.find(
    { seatKey: { $in: ideas.map((idea) => makeSeatKey(idea, city)) } },
    'seatKey',
  ).lean();
  const takenKeys = new Set(taken.map((seat) => seat.seatKey));
  return ideas.filter((idea) => !takenKeys.has(makeSeatKey(idea, city)));
}

/** Hiding keeps the seat, but takes the card off the list. */
export async function setVisible(userId: string, visible: boolean) {
  const { matchedCount } = await FounderProfile.updateOne({ userId }, { visible });
  if (!matchedCount) throw new NotFound('You are not in the club.');
}

/** Removes the card, its seat, and every request to or from this person. */
export async function leaveClub(userId: string) {
  await mongoose.connection.transaction(async (session) => {
    await SeatClaim.deleteOne({ userId }).session(session);
    await FounderProfile.deleteOne({ userId }).session(session);
    await IntroRequest.deleteMany({
      $or: [{ fromUserId: userId }, { toUserId: userId }],
    }).session(session);
  });
}

/** Other founders. Only for people who hold a seat. */
export async function listFounders(userId: string, { city, category, q, page }: FounderFilter) {
  await requireSeat(userId);
  const others = { hasSeat: true, visible: true, userId: { $ne: new Types.ObjectId(userId) } };
  const words = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const filter: QueryFilter<FounderProfileDoc> = {
    ...others,
    ...(city && { cityKey: city }),
    ...(category && { categoryKey: category }),
    ...(q.trim() && {
      $or: ['name', 'company', 'category', 'offer', 'ask'].map((key) => ({ [key]: words })),
    }),
  };
  const options = (key: 'city' | 'category') =>
    FounderProfile.aggregate<{ _id: string; label: string }>([
      { $match: others },
      { $sort: { createdAt: 1 } },
      { $group: { _id: `$${key}Key`, label: { $first: `$${key}` } } },
      { $sort: { label: 1 } },
      { $limit: 200 },
    ]).then((rows) => rows.map(({ _id, label }) => ({ value: _id, label })));

  const [profiles, matching, total, cities, categories] = await Promise.all([
    FounderProfile.find(filter)
      .sort({ createdAt: -1, _id: 1 })
      .skip((page - 1) * FOUNDERS_PER_PAGE)
      .limit(FOUNDERS_PER_PAGE)
      .lean(),
    FounderProfile.countDocuments(filter),
    FounderProfile.countDocuments(others),
    options('city'),
    options('category'),
  ]);

  const ids = profiles.map((profile) => profile.userId);
  const requests = await IntroRequest.find({
    $or: [
      { fromUserId: userId, toUserId: { $in: ids }, ...stillOpen() },
      { fromUserId: userId, toUserId: { $in: ids }, status: 'accepted' },
      { fromUserId: { $in: ids }, toUserId: userId, status: 'accepted' },
    ],
  }).lean();
  const introWith = (id: Types.ObjectId): FounderCard['intro'] => {
    const between = requests.filter((r) => r.toUserId.equals(id) || r.fromUserId.equals(id));
    if (between.some((r) => r.status === 'accepted')) return 'accepted';
    return between.length ? 'pending' : 'none';
  };
  const founders = profiles.map((profile): FounderCard => {
    const { name, company, offer, ask } = profile;
    const intro = introWith(profile.userId);
    return {
      id: String(profile._id),
      ...{ name, company, category: profile.category, city: profile.city, offer, ask, intro },
      links: intro === 'accepted' ? linksOf(profile) : null,
    };
  });
  return {
    founders,
    matching,
    total,
    pages: Math.max(1, Math.ceil(matching / FOUNDERS_PER_PAGE)),
    cities,
    categories,
  };
}
export type FounderList = Awaited<ReturnType<typeof listFounders>>;

/** How many founders have joined. The only thing people outside the club may know. */
export const countFounders = () => SeatClaim.countDocuments();

/** Asks another founder for a 1:1. */
export async function askForIntro(userId: string, profileId: string, note: string) {
  await requireSeat(userId);
  const target = await FounderProfile.findOne({
    _id: profileId,
    hasSeat: true,
    visible: true,
  }).lean();
  if (!target) throw new NotFound('This founder is no longer in the club.');
  if (target.userId.equals(userId)) throw new AppError('yourself', 'This is your own card.');
  const pair = { fromUserId: userId, toUserId: target.userId };
  const asked = () =>
    new AppError('already_asked', `You already asked ${target.name}. Give them some time.`, 409);

  const known = await IntroRequest.findOne({
    $or: [
      { ...pair, ...stillOpen() },
      { ...pair, status: 'accepted' },
      { fromUserId: target.userId, toUserId: userId, status: 'accepted' },
      { fromUserId: target.userId, toUserId: userId, status: 'pending', ...stillOpen() },
    ],
  }).lean();
  if (known?.status === 'accepted') {
    throw new AppError('already_met', `You and ${target.name} are connected already.`, 409);
  }
  if (known?.fromUserId.equals(userId)) throw asked(); // also when declined, so it stays silent
  if (known) {
    throw new AppError('asked_you', `${target.name} already asked you. Accept their request.`, 409);
  }

  await IntroRequest.init();
  const giveBack = await takeOne({
    key: `intro:${userId}`,
    max: REQUESTS_PER_DAY,
    windowMs: DAY_MS,
    message: `You can ask ${REQUESTS_PER_DAY} founders a day. Try again tomorrow.`,
  });
  try {
    // MongoDB removes expired requests about once a minute. Don't let one block a new request.
    await IntroRequest.deleteMany({ ...pair, expiresAt: { $lte: new Date() } });
    const request = await IntroRequest.create({
      ...pair,
      note,
      expiresAt: new Date(Date.now() + EXPIRES_AFTER_MS),
    });
    await enqueue('notify-intro', { requestId: String(request._id) }).catch((error: unknown) => {
      // The request is saved and shows in the app. Only the email is missing.
      reportError('Could not queue an intro notice', error);
    });
  } catch (error) {
    await giveBack();
    throw (error as Duplicate).code === 11000 ? asked() : error;
  }
}

async function toViews(requests: (IntroRequestDoc & { _id: Types.ObjectId })[]) {
  const profiles = await FounderProfile.find({
    userId: { $in: requests.map((request) => request.fromUserId) },
  }).lean();
  return requests.flatMap((request): IntroView[] => {
    const from = profiles.find((profile) => profile.userId.equals(request.fromUserId));
    if (!from) return []; // they left the club
    const accepted = request.status === 'accepted';
    return [
      {
        id: String(request._id),
        name: from.name,
        company: from.company,
        category: from.category,
        city: from.city,
        note: request.note,
        askedAt: request.createdAt.toISOString(),
        accepted,
        links: accepted ? linksOf(from) : null,
      },
    ];
  });
}

/** Requests this person received and did not decline. */
export async function listIntros(userId: string) {
  const requests = await IntroRequest.find({
    toUserId: userId,
    $or: [{ status: 'pending', ...stillOpen() }, { status: 'accepted' }],
  })
    .sort({ createdAt: -1 })
    .limit(MAX_REQUESTS_SHOWN)
    .lean();
  return toViews(requests);
}

/** Only the two people in it can read a request. For anyone else it does not exist. */
export async function getIntro(userId: string, requestId: string) {
  const request = await IntroRequest.findOne({
    _id: requestId,
    $or: [{ fromUserId: userId }, { toUserId: userId }],
  }).lean();
  if (!request) throw new NotFound('We could not find that request.');
  const mine = request.fromUserId.equals(userId);
  return {
    id: requestId,
    note: request.note,
    // The person who asked never learns that the answer was no.
    status: mine && request.status === 'declined' ? 'pending' : request.status,
  };
}

/** Accepting shows both founders each other's links. Declining tells nobody. */
export async function answerIntro(userId: string, requestId: string, accept: boolean) {
  const request = await IntroRequest.findOneAndUpdate(
    { _id: requestId, toUserId: userId, status: 'pending', ...stillOpen() },
    {
      $set: { status: accept ? 'accepted' : 'declined', respondedAt: new Date() },
      ...(accept && { $unset: { expiresAt: 1 } }),
    },
    { returnDocument: 'after' },
  ).lean();
  if (!request) throw new NotFound('This request is no longer open.');
  return accept ? ((await toViews([request]))[0] ?? null) : null;
}

/** Other people write these words, and our email carries them. Links in a name are never needed. */
const plain = (text: string) => oneLine(removeLinks(text));

/** Job: emails the founder who was asked. Runs again after a failure, never after a success. */
export async function notifyIntro({ requestId }: Jobs['notify-intro']) {
  if (getEnv().SENDING_DISABLED) return; // it still shows in the app
  const request = await IntroRequest.findOne({
    _id: requestId,
    status: 'pending',
    noticeSentAt: null,
    ...stillOpen(),
  }).lean();
  if (!request) return;
  const [from, to] = await Promise.all([
    FounderProfile.findOne({ userId: request.fromUserId }).lean(),
    User.findById(request.toUserId, 'email').lean(),
  ]);
  if (!from || !to?.email) return;
  const who = `${plain(from.name) || 'A founder'} from ${plain(from.company) || 'the club'}`;
  await sendNotice({
    to: to.email,
    subject: `${who} would like a 1:1`,
    text: `${who} would like a 1:1.

Note: ${request.note}

Reply in FlareFlo: ${getEnv().APP_URL}/network

You get this email because you joined the founders' club on FlareFlo.`,
  });
  await IntroRequest.updateOne({ _id: requestId }, { noticeSentAt: new Date() });
}

/** The request still shows in the app, so a missing email is only worth a log line. */
export async function failNotice({ requestId }: Jobs['notify-intro']) {
  log.error({ introId: requestId }, 'Gave up on an intro notice');
}

/** For FlareFlo's own team. */
export async function listSeats() {
  const seats = await SeatClaim.find().sort({ claimedAt: -1 }).limit(500).lean();
  const profiles = await FounderProfile.find(
    { userId: { $in: seats.map((seat) => seat.userId) } },
    'userId name company',
  ).lean();
  return seats.map((seat) => {
    const holder = profiles.find((profile) => profile.userId.equals(seat.userId));
    return {
      id: String(seat._id),
      category: seat.category,
      city: seat.city,
      claimedAt: seat.claimedAt.toISOString(),
      name: holder?.name ?? '',
      company: holder?.company ?? '',
    };
  });
}

/** For FlareFlo's own team. The founder keeps their card, but it is hidden until they claim a seat. */
export async function freeSeat(admin: { workspaceId: string; userId: string }, seatId: string) {
  const seat = await mongoose.connection.transaction(async (session) => {
    const freed = await SeatClaim.findByIdAndDelete(seatId).session(session).lean();
    if (!freed) throw new NotFound('That seat is free already.');
    await FounderProfile.updateOne({ userId: freed.userId }, { hasSeat: false }, { session });
    return freed;
  });
  await audit(admin, 'seat.freed', { seatKey: seat.seatKey, founderId: String(seat.userId) });
}
