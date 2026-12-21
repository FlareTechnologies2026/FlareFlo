import { Deck } from '@/server/db/models/deck';

/** A deck record without the PDF. */
export const addDeckForTest = ({ workspaceId, userId }: { workspaceId: string; userId: string }) =>
  Deck.create({
    workspaceId,
    uploadedBy: userId,
    version: 1,
    fileName: 'deck.pdf',
    size: 1,
    s3Key: `decks/${workspaceId}`,
    pages: 1,
    text: 'Slides',
  });
