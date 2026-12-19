import { expect, test } from '@playwright/test';
import { db, signInAs } from './db';

const fill = 'Fill the rest for me';

test('Claude fills only empty answers, which are saved and counted', async ({ page, context }) => {
  await signInAs(context, 'Riya');
  await page.goto('/ideal-customer');
  await expect(page.getByRole('button', { name: fill })).toBeDisabled();

  await page
    .getByLabel('What do you sell, in one sentence?')
    .fill('LinkedIn outreach for founders');
  await page.getByLabel('Which countries or cities?').fill('Dubai');
  await page.getByRole('button', { name: '11-50', exact: true }).click();
  await page.getByRole('button', { name: fill }).click();
  // Typed while Claude is still working. It must stay.
  await page.getByLabel('Who signs the cheque?').fill('Head of Sales');

  await expect(page.getByText('Filled in. Check each answer and change anything.')).toBeVisible();
  await expect(page.getByLabel('Which industries')).toHaveValue('SaaS, Fintech');
  await expect(page.getByLabel('Which countries or cities?')).toHaveValue('Dubai');
  await expect(page.getByLabel('Who signs the cheque?')).toHaveValue('Head of Sales');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Which industries')).toHaveValue('SaaS, Fintech');
  await expect(page.getByLabel('What shows a company needs you')).toHaveValue(
    /hiring sales people/,
  );
  await expect(page.getByRole('button', { name: '11-50', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('Claude AI')).toContainText('Ready');

  await page.goto('/settings');
  await expect(page.getByText('AI usage this month: 300 tokens in 1 call.')).toBeVisible();
});

test('two tabs keep each other’s answers', async ({ context }) => {
  await signInAs(context, 'Omar');
  const [first, second] = [await context.newPage(), await context.newPage()];
  await first.goto('/ideal-customer');
  await second.goto('/ideal-customer');
  await first.getByLabel('Which industries').fill('Logistics');
  await second.getByLabel('Your best proof').fill('Doubled sales for a client');
  await expect(first.getByText('Saved', { exact: true })).toBeVisible();
  await expect(second.getByText('Saved', { exact: true })).toBeVisible();
  await first.reload();
  await expect(first.getByLabel('Which industries')).toHaveValue('Logistics');
  await expect(first.getByLabel('Your best proof')).toHaveValue('Doubled sales for a client');
});

test('checks titles and the link before moving on, and saves at once', async ({
  page,
  context,
}) => {
  const { userId } = await signInAs(context, 'Ana');
  await page.goto('/ideal-customer');
  const next = page.getByRole('button', { name: 'Save and find buyers' });
  await page.getByLabel('Where should interested people').fill('http://cal.com/ana');
  await next.click();
  await expect(page.locator('#titles-error')).toHaveText('Add the job titles you sell to first.');
  await expect(page.locator('#bookingUrl-error')).toHaveText('The link must start with https://');
  await page.getByLabel('Where should interested people').fill('https://cal.com/ana');
  await page.getByLabel('Who signs the cheque?').fill('CEO');
  await next.click();
  await expect(page).toHaveURL('/leads');
  const user = await db().collection('users').findOne({ _id: userId });
  const icp = await db().collection('icps').findOne({ workspaceId: user!.defaultWorkspaceId });
  expect(icp).toMatchObject({ titles: ['CEO'], bookingUrl: 'https://cal.com/ana' });
});

test('a bad API key shows a plain message', async ({ page, context }) => {
  await signInAs(context, 'Dan');
  await page.goto('/ideal-customer');
  await page.getByLabel('What do you sell, in one sentence?').fill('bad key');
  await page.getByRole('button', { name: fill }).click();
  await expect(
    page.getByText("Claude didn't accept our API key. Ask your admin to check it."),
  ).toBeVisible();
});
