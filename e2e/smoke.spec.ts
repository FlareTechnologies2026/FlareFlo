import { expect, test, type Page } from '@playwright/test';
import { ObjectId } from 'mongodb';
import { db, signInAs } from './db';
import { FAKE_GOOGLE_URL } from './fake-google';

/** Collects what the browser blocks or complains about. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${page.url()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`${page.url()}: ${error.message}`));
  return problems;
}

test('from sign-in to the first drafts in Gmail', async ({ page, context }) => {
  test.setTimeout(120_000);
  const problems = watch(page);
  const { userId } = await signInAs(context, 'Riya');

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tell FlareFlo who you sell to' })).toBeVisible();
  await expect(page.getByText('0 of 5 done')).toBeVisible();

  await page.goto('/settings');
  await page.getByLabel('Booking link').fill('https://cal.com/riya');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page.getByLabel('Apollo API key').fill('good');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Apollo is connected.')).toBeVisible();
  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await expect(page.getByText('Gmail is connected.')).toBeVisible();

  await page.goto('/ideal-customer');
  await page.getByLabel('What do you sell, in one sentence?').fill('Outreach for founders');
  await page.getByLabel('Who signs the cheque?').fill('CEO');
  await page.getByRole('button', { name: 'Save and find buyers' }).click();
  await page.getByRole('button', { name: 'Find buyers now' }).click();
  await expect(page.getByText(/^Found \d+ new people\. Scoring them now/)).toBeVisible();
  await expect(page.getByText('Scoring…')).toHaveCount(0, { timeout: 40_000 });

  await page.getByRole('checkbox', { name: /^Select Person1 / }).click();
  await page.getByRole('button', { name: 'Write messages for 1 selected' }).click();
  await expect(page).toHaveURL(/\/approvals/, { timeout: 40_000 });
  const card = page.getByRole('article', { name: /^Message to Person1 / });
  await card.getByLabel('Email to').fill(`first-${userId}@buyer.example`);
  await card.getByLabel('Email to').blur();
  await expect(card.getByRole('status')).toHaveText('Saved');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '1 message waiting for your OK' })).toBeVisible();
  await page.getByRole('link', { name: 'Review now' }).click();
  await card.getByRole('button', { name: 'Approve and save to Gmail' }).click();
  await expect(page.getByText(/^Saved to your Gmail drafts for Person1/)).toBeVisible({
    timeout: 30_000,
  });

  await page.goto('/approvals?done=1');
  await expect(page.getByText('Saved to Gmail drafts').first()).toBeVisible();
  const drafts: { how: string; raw: string }[] = await (
    await fetch(`${FAKE_GOOGLE_URL}/test/messages`)
  ).json();
  const mine = drafts.filter(({ raw }) => raw.includes(`first-${userId}@buyer.example`));
  expect(mine.map(({ how }) => how)).toEqual(['draft']);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Check your replies' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Set up FlareFlo' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('every page is safe to show, and nothing on it is blocked', async ({ page, context }) => {
  const problems = watch(page);
  const paths = ['/', '/ideal-customer', '/leads', '/approvals', '/replies', '/investors'];
  const check = async (path: string) => {
    const response = (await page.goto(path, { waitUntil: 'networkidle' }))!;
    const headers = response.headers();
    expect(headers['x-frame-options'], path).toBe('DENY');
    expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(headers['strict-transport-security'], path).toContain('max-age=');
    const policy = headers['content-security-policy'];
    expect(policy, path).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
    expect(policy, path).not.toContain('unsafe-eval');
  };
  await check('/sign-in');
  await signInAs(context, 'Riya');
  for (const path of [...paths, '/network', '/settings']) await check(path);
  expect(problems).toEqual([]);

  // The policy works: code that gets into the page does not run.
  await page.evaluate(() => {
    const image = document.createElement('img');
    image.setAttribute('onerror', 'window.hacked = true');
    image.src = 'data:broken';
    document.body.append(image);
  });
  await expect.poll(() => problems.join()).toContain('Content Security Policy');
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
});

test('the example can be explored and cleared, but not sent', async ({ page, context }) => {
  await signInAs(context, 'Riya');
  await page.goto('/');
  await page.getByRole('button', { name: 'Show me an example' }).click();
  await expect(page.getByText('Example data.')).toBeVisible();
  await expect(page.getByRole('link', { name: /^4\s*People found$/ })).toBeVisible();

  await page.goto('/leads');
  await expect(page.getByText('Riya Kapoor')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Select Omar Haddad' })).toHaveCount(0);
  await page.goto('/approvals');
  const card = page.getByRole('article', { name: 'Message to Riya Kapoor' });
  await expect(card.getByText("This is an example. It can't be sent.")).toBeVisible();
  await expect(card.getByRole('button', { name: /Approve/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear examples and start' }).click();
  await expect(page.getByText('Example data.')).toHaveCount(0);
  await page.goto('/leads');
  await expect(page.getByRole('heading', { name: 'No buyers yet' })).toBeVisible();
});

test('the owner can download everything and delete the workspace', async ({ page, context }) => {
  const { userId } = await signInAs(context, 'Riya');
  await page.goto('/settings');
  const user = await db().collection('users').findOne({ _id: userId });
  const workspaceId = user!.defaultWorkspaceId as ObjectId;
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/^flareflo-\d{4}-\d\d-\d\d\.json$/);

  const { name } = (await db().collection('workspaces').findOne({ _id: workspaceId }))!;
  await page.getByRole('button', { name: 'Delete workspace' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('something else');
  await dialog.getByRole('button', { name: 'Delete everything' }).click();
  await expect(dialog.getByText('Type the name of the workspace exactly.')).toBeVisible();
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: 'Delete everything' }).click();
  await expect(page).toHaveURL('/sign-in');
  expect(await db().collection('workspaces').countDocuments({ _id: workspaceId })).toBe(0);
  expect(await db().collection('memberships').countDocuments({ workspaceId })).toBe(0);
  await page.goto('/leads');
  await expect(page).toHaveURL('/sign-in');
});

test('the health check sees the worker', async ({ request }) => {
  await expect
    .poll(async () => (await (await request.get('/api/health')).json()) as object)
    .toEqual({ ok: true, db: 'ok', worker: 'ok' });
});
