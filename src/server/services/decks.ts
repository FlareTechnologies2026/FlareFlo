import { randomUUID } from 'node:crypto';
import { AiOutputError, AppError, NotFound } from '@/lib/errors';
import { MAX_DECK_BYTES, type DeckView } from '@/lib/raise';
import * as deckReview from '@/server/ai/prompts/deckReview';
import { Deck, type DeckDoc } from '@/server/db/models/deck';
import { generateJson } from '@/server/integrations/anthropic';
import { looksLikePdf, readPdf } from '@/server/integrations/pdf';
import {
  deleteDeckFile,
  getDeckFile,
  putDeckFile,
  requireStorage,
} from '@/server/integrations/storage';
import { audit } from './audit';
import { takeOne } from './rate-limit';
import { getRaiseFacts } from './raise-profile';

type Actor = { workspaceId: string; userId: string };

const SHOWN = 20;
const REVIEW_TIMEOUT_MS = 3 * 60_000;

/** No folders and no control characters, so the name is safe to show and to download as. */
export const cleanFileName = (name: string) =>
  name
    .split(/[\\/]/)
    .at(-1)!
    .replace(/[\u0000-\u001f\u007f"<>:|?*]/g, '')
    .trim()
    .slice(0, 120) || 'deck.pdf';

const toView = (deck: DeckDoc & { _id: unknown }): DeckView => ({
  id: String(deck._id),
  version: deck.version,
  fileName: deck.fileName,
  pages: deck.pages,
  uploadedAt: deck.createdAt.toISOString(),
  feedback: deck.feedback
    ? {
        score: deck.feedback.score,
        oneLine: deck.feedback.oneLine,
        strengths: [...deck.feedback.strengths],
        fixes: [...deck.feedback.fixes],
      }
    : null,
});

/** The newest first. */
export async function listDecks(workspaceId: string) {
  const decks = await Deck.find({ workspaceId }).sort({ version: -1 }).limit(SHOWN).lean();
  return decks.map(toView);
}

/** Checks and reads the PDF, stores it, and adds it as the next version. */
export async function addDeck(by: Actor, bytes: Uint8Array, name: string) {
  const { workspaceId, userId } = by;
  requireStorage();
  if (bytes.length > MAX_DECK_BYTES) {
    throw new AppError('too_big', 'That file is over 20 MB. Export a smaller PDF.', 413);
  }
  if (!looksLikePdf(bytes)) {
    throw new AppError('not_pdf', 'That file is not a PDF. Export your deck as a PDF first.', 415);
  }
  await takeOne({
    key: `deck:${workspaceId}`,
    max: 20,
    windowMs: 60 * 60_000,
    message: 'That was a lot of uploads. Try again in an hour.',
  });
  const { pages, text } = await readPdf(bytes);
  const s3Key = `workspaces/${workspaceId}/decks/${randomUUID()}.pdf`;
  await Deck.init(); // the unique index must exist first
  await putDeckFile(s3Key, bytes);

  const save = async () => {
    const last = await Deck.findOne({ workspaceId }, 'version').sort({ version: -1 }).lean();
    return Deck.create({
      workspaceId,
      uploadedBy: userId,
      version: (last?.version ?? 0) + 1,
      fileName: cleanFileName(name),
      size: bytes.length,
      s3Key,
      pages,
      text,
    });
  };
  try {
    const deck = await save().catch((error: { code?: number }) => {
      if (error.code === 11000) return save(); // a teammate uploaded one at the same moment
      throw error;
    });
    await audit(by, 'deck.uploaded', { deckId: String(deck._id), version: deck.version });
    return toView(deck);
  } catch (error) {
    await deleteDeckFile(s3Key).catch(() => {}); // don't leave a file nobody can see
    throw error;
  }
}

/** Asks Claude to read one version. The answer is saved with it. */
export async function reviewDeck({ workspaceId }: Actor, deckId: string): Promise<DeckView> {
  const own = { _id: deckId, workspaceId };
  const deck = await Deck.findOneAndUpdate(
    {
      ...own,
      $or: [
        { reviewingAt: null },
        { reviewingAt: { $lt: new Date(Date.now() - REVIEW_TIMEOUT_MS) } },
      ],
    },
    { reviewingAt: new Date() },
  )
    .select('+text')
    .lean();
  if (!deck) {
    if (!(await Deck.exists(own))) throw new NotFound('We could not find that deck.');
    throw new AppError('busy', 'Claude is reading this deck already.', 409);
  }
  try {
    const { profile } = await getRaiseFacts(workspaceId);
    const answer = await generateJson({
      workspaceId,
      purpose: 'deck_review',
      ...deckReview.build({ profile, text: deck.text }),
      schema: deckReview.schema,
    });
    const feedback = deckReview.tidy(answer);
    if (!feedback) throw new AiOutputError();
    const saved = await Deck.findOneAndUpdate(own, { feedback }, { returnDocument: 'after' })
      .lean()
      .orFail(() => new NotFound('We could not find that deck.'));
    return toView(saved);
  } finally {
    await Deck.updateOne(own, { reviewingAt: null });
  }
}

/** Only for the workspace that uploaded it. */
export async function openDeck(workspaceId: string, deckId: string) {
  const deck = await Deck.findOne({ _id: deckId, workspaceId }).lean();
  if (!deck) throw new NotFound('We could not find that deck.');
  return { fileName: deck.fileName, size: deck.size, body: await getDeckFile(deck.s3Key) };
}
