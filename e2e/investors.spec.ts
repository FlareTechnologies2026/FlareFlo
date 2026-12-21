import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { DECK_SLIDES, makePdf } from '../tests/fixtures/pdf';
import { signInAs } from './db';

const pdf = (slides: string[], name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(makePdf(slides)),
});

test('check a deck, find investors, and write to them', async ({ page, context, browser }) => {
  await signInAs(context, 'Riya');
  await page.goto('/settings');
  await page.getByLabel('Apollo API key').fill('good');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Apollo is connected.')).toBeVisible();

  await page.goto('/investors');
  await expect(page.getByLabel('Where should investors be?')).toHaveValue(
    'United States, India, Singapore, United Arab Emirates',
  );
  await page.getByRole('button', { name: 'Find investors' }).click();
  await expect(page.locator('#what-error')).toContainText('Write what you do first.');
  await page.getByLabel('What you do, and for whom').fill('Software for small clinics');

  // Slides that are pictures, then a real deck.
  const chooser = page.getByLabel('Pitch deck');
  await chooser.setInputFiles(pdf(['', ''], 'pictures.pdf'));
  await expect(page.locator('#deck-error')).toContainText('selectable text');
  await chooser.setInputFiles(pdf(DECK_SLIDES, 'Acme déck.pdf'));
  await expect(page.getByText('Version 1 · 3 slides.')).toBeVisible();
  await expect(page.locator('#deck-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Check my deck' }).click();
  await expect(page.getByText('A clear story with real customers.')).toBeVisible();
  await expect(page.getByText('/10')).toBeVisible();
  await expect(page.getByText('Add a slide about the team.')).toBeVisible();

  const link = page.getByRole('link', { name: 'Download' });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe('Acme déck.pdf');
  expect(await readFile(await download.path())).toEqual(Buffer.from(makePdf(DECK_SLIDES)));

  // Nobody else can open the deck: not another workspace, and not without signing in.
  const url = (await link.getAttribute('href'))!;
  const other = await browser.newContext();
  const signedOut = await other.request.get(url, { maxRedirects: 0 });
  expect(signedOut.status()).toBeGreaterThanOrEqual(300);
  expect(signedOut.headers()['content-type'] ?? '').not.toContain('pdf');
  await signInAs(other, 'Omar');
  expect((await other.request.get(url)).status()).toBe(404);
  await other.close();

  await chooser.setInputFiles(pdf(DECK_SLIDES, 'Acme 2.pdf'));
  await expect(page.getByText('Version 2 · 3 slides.')).toBeVisible();
  await expect(page.getByText('Previous versions (1)')).toBeVisible();

  await page.getByRole('button', { name: 'Find investors' }).click();
  await expect(page.getByText('Found 25 new investors.')).toBeVisible();
  await expect(page.getByText('Partners at seed funds back companies like yours.')).toHaveCount(
    25,
    { timeout: 30_000 },
  );
  await page.getByRole('checkbox', { name: 'Select Person1 T.', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Select Person2 T.', exact: true }).check();
  await page.getByRole('button', { name: 'Write emails for 2 selected' }).click();
  await expect(page.locator('#company-error')).toContainText('Write your company name first.');
  await page.getByLabel('Company', { exact: true }).fill('Acme');
  await page.getByRole('button', { name: 'Write emails for 2 selected' }).click();
  await expect(page).toHaveURL(/\/approvals\?kind=investor/, { timeout: 30_000 });
  await expect(page.getByRole('article')).toHaveCount(2);
  await page.goto('/approvals');
  await expect(page.getByRole('article')).toHaveCount(0);

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/investors');
  await expect(page.getByRole('heading', { name: '25 investors' })).toBeVisible();
  await page.screenshot({ path: 'test-results/investors-360.png', fullPage: true });
  const overflow = () => document.documentElement.scrollWidth - innerWidth;
  expect(await page.evaluate(overflow)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: 'test-results/investors-1280.png' });
});
