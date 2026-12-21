import { AppError } from '@/lib/errors';

const MAX_PAGES = 40;
const MAX_CHARS = 200_000;
const TIMEOUT_MS = 30_000;
/** Less than this means the slides are pictures. */
const MIN_CHARS = 80;

const unreadable = () =>
  new AppError('bad_pdf', "We couldn't open that PDF. Export it again, without a password.");

/** A PDF starts with "%PDF-". Some tools put a few bytes in front. */
export const looksLikePdf = (bytes: Uint8Array) =>
  Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-');

/** Reads the words on up to 40 slides. Each slide starts with "[Slide n]". */
export async function readPdf(bytes: Uint8Array): Promise<{ pages: number; text: string }> {
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(bytes), // pdf.js takes over the memory, so give it a copy
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(unreadable()), TIMEOUT_MS);
  });
  const read = async () => {
    const pdf = await task.promise;
    const slides: string[] = [];
    let words = 0;
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      const text = items
        .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : ''))
        .join('')
        .replace(/[^\S\n]+/g, ' ')
        .replace(/ ?\n\s*/g, '\n')
        .trim();
      page.cleanup();
      words += text.replace(/\s/g, '').length;
      if (text) slides.push(`[Slide ${n}]\n${text}`);
    }
    return { pages: pdf.numPages, words, text: slides.join('\n\n').slice(0, MAX_CHARS) };
  };
  try {
    const { pages, words, text } = await Promise.race([read(), tooSlow]);
    if (words < MIN_CHARS) {
      throw new AppError(
        'image_pdf',
        'We found almost no words in this PDF, so the slides are probably images. Export it again with selectable text, then upload it.',
      );
    }
    return { pages, text };
  } catch (error) {
    throw error instanceof AppError ? error : unreadable();
  } finally {
    clearTimeout(timer);
    await task.destroy().catch(() => {});
  }
}
