import { expect, test } from '@playwright/test';
import { db, signInAs } from './db';

const PAGES = [
  ['/', "You don't need a sales team yet."],
  ['/ideal-customer', 'Who do you sell to?'],
  ['/leads', 'Find buyers'],
  ['/approvals', 'Approve messages'],
  ['/replies', 'Replies'],
  ['/investors', 'Raise money'],
  ['/network', 'Meet founders'],
  ['/settings', 'Settings'],
] as const;

test('signed-out visitors go to sign-in, which asks Google for basic scopes only', async ({
  page,
}) => {
  let googleUrl = '';
  await page.route('https://accounts.google.com/**', (route) => {
    googleUrl = route.request().url();
    return route.fulfill({ body: 'google' });
  });
  await page.goto('/leads');
  await expect(page).toHaveURL('/sign-in');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.waitForURL('https://accounts.google.com/**');
  const params = new URL(googleUrl).searchParams;
  expect(params.get('scope')).toBe('openid email profile');
  expect(params.get('redirect_uri')).toBe('http://localhost:3100/api/auth/callback/google');
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every page renders at 360px without sideways scroll (${colorScheme})`, async ({
    page,
    context,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 360, height: 740 });
    await signInAs(context, 'Riya');
    for (const [path, heading] of PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page.locator('nav [aria-current=page]')).toBeInViewport();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, path).toBe(0);
    }
  });
}

test('settings save, show errors, and survive a reload', async ({ page, context }) => {
  const { userId } = await signInAs(context, 'Riya');
  await page.goto('/settings');
  await page.getByLabel('Booking link').fill('http://example.com');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.locator('#bookingUrl-error')).toHaveText('The link must start with https://');

  await page.getByLabel('Booking link').fill('https://cal.com/riya');
  await page.getByLabel('Workspace name').fill('Northwind');
  await page.getByLabel(/Send right away/).click();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await page.getByRole('button', { name: 'Yes, send when I approve' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Workspace name')).toHaveValue('Northwind');
  await expect(page.getByLabel(/Send right away/)).toBeChecked();
  expect(
    await db().collection('auditlogs').countDocuments({ userId, action: 'settings.updated' }),
  ).toBe(1);
});

test('an invite link adds a member, who cannot use admin actions', async ({ browser }) => {
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await signInAs(ownerContext, 'Owner');
  const member = await signInAs(memberContext, 'Member');

  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto('/settings');
  await ownerPage.getByLabel('Invite someone').fill(member.email);
  await ownerPage.getByRole('button', { name: 'Make invite link' }).click();
  const link = await ownerPage.getByLabel('Invite link', { exact: true }).inputValue();

  const memberPage = await memberContext.newPage();
  await memberPage.goto(link);
  await memberPage.getByRole('button', { name: 'Join the team' }).click();
  await expect(memberPage).toHaveURL('/');
  await memberPage.goto('/settings');
  await expect(
    memberPage.getByText('Your founder or an admin manages these settings.'),
  ).toBeVisible();
  await expect(memberPage.getByRole('button', { name: 'Make invite link' })).toHaveCount(0);

  // Replay the owner's own "save settings" request with the member's cookies.
  await ownerPage.reload();
  const sent = ownerPage.waitForRequest(
    (r) => r.method() === 'POST' && !!r.headers()['next-action'],
  );
  await ownerPage.getByRole('button', { name: 'Save settings' }).click();
  const request = await sent;
  const replay = await memberContext.request.post('/settings', {
    headers: {
      'next-action': request.headers()['next-action'],
      'content-type': request.headers()['content-type'],
      accept: 'text/x-component',
      origin: 'http://localhost:3100',
    },
    data: request.postDataBuffer()!,
  });
  expect(await replay.text()).toContain('"status":403');
  expect(
    await db()
      .collection('auditlogs')
      .countDocuments({ userId: member.userId, action: 'settings.updated' }),
  ).toBe(0);

  // The owner removes them, after the confirm dialog.
  await ownerPage.reload();
  await ownerPage.getByRole('button', { name: 'Remove' }).click();
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(ownerPage.getByText('Member was removed.')).toBeVisible();
  expect(await db().collection('memberships').countDocuments({ userId: owner.userId })).toBe(1);
});
