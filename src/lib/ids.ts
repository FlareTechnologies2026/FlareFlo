import { z } from 'zod';

/** A MongoDB id sent by the browser. */
export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Unknown item.');
