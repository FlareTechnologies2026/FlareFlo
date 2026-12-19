import { expect, test, type Page } from '@playwright/test';
import { signInAs } from './db';

async function connectApollo(page: Page, key: string) {
  await page.goto('/settings');
  await page.getByLabel('Apollo API key').fill(key);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}

async function answerTitles(page: Page) {
  await page.goto('/ideal-customer');
  await page.getByLabel('What do you sell, in one sentence?').fill('Outreach for founders');
  await page.getByLabel('Who signs the cheque?').fill('CEO');
  await page.getByLabel('Who should we never contact?').fill('company 25');
  await page.getByRole('button', { name: 'Save and find buyers' }).click();
  await expect(page).toHaveURL('/leads');
}

test('connect Apollo, find buyers, and see scores arrive by themselves', async ({
  page,
  context,
}) => {
  await signInAs(context, 'Riya');
  await connectApollo(page, 'bad');
  await expect(page.locator('#apolloKey-error')).toContainText("Apollo didn't accept that key");
  await connectApollo(page, 'good');
  await expect(page.getByText('Apollo is connected.')).toBeVisible();

  await answerTitles(page);
  await expect(page.getByRole('heading', { name: 'No buyers yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Find buyers now' }).click();
  await expect(page.getByText('Found 24 new people.')).toBeVisible();
  await expect(page.getByText('24 people · 0 selected')).toBeVisible();
  await expect(page.getByText('Their title fits what you sell.')).toHaveCount(24, {
    timeout: 30_000,
  });

  await page.getByRole('button', { name: 'Select hot and warm' }).click();
  await expect(page.getByText('24 people · 16 selected')).toBeVisible();
  // The selection survives a filter and a search.
  await page.getByLabel('Fit', { exact: true }).selectOption('cold');
  await expect(page.getByText('8 people · 16 selected')).toBeVisible();
  await page.getByLabel('Fit', { exact: true }).selectOption('');
  const search = page.getByLabel('Search by name or company');
  await search.pressSequentially('company 24', { delay: 120 });
  await expect(page.getByText('1 person · 16 selected')).toBeVisible();
  await expect(search).toBeFocused();
  await search.fill('');
  await expect(page.getByText('24 people · 16 selected')).toBeVisible();

  await page.getByRole('button', { name: 'Find more buyers' }).click();
  await expect(page.getByText('49 people')).toBeVisible();
  await page.getByRole('button', { name: 'Find more buyers' }).click();
  await expect(page.getByText('No new matches.')).toBeVisible();

  await page.getByRole('button', { name: 'Add someone' }).click();
  await page.getByRole('button', { name: 'Add to list' }).click();
  await expect(page.locator('#lead-name-error')).toHaveText('Add their name.');
  await page.getByLabel('Name', { exact: true }).fill('Ana Diaz');
  await page.getByLabel('Company', { exact: true }).fill('Sol');
  await page.getByRole('button', { name: 'Add to list' }).click();
  await expect(page.getByText('Ana Diaz was added.')).toBeVisible();
  await expect(page.getByText('50 people')).toBeVisible();
});

test('an expired key asks the founder to reconnect', async ({ page, context }) => {
  await signInAs(context, 'Omar');
  await connectApollo(page, 'expired');
  await expect(page.getByText('Apollo is connected.')).toBeVisible();
  await answerTitles(page);
  await page.getByRole('button', { name: 'Find buyers now' }).click();
  await expect(page.getByText('Apollo no longer accepts your API key.')).toBeVisible();
  await page.getByRole('link', { name: 'Reconnect' }).click();
  await expect(page.getByLabel('Apollo API key')).toBeVisible();
});
