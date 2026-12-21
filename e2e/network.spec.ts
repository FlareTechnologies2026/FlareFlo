import { expect, test, type Browser, type Page } from '@playwright/test';
import { ADMIN_EMAIL, signInAs } from './db';
import { FAKE_SES_URL, type FakeEmail } from './fake-ses';

async function open(browser: Browser, name: string, email?: string) {
  const context = await browser.newContext();
  const user = await signInAs(context, name, email);
  const page = await context.newPage();
  await page.goto('/network');
  return { ...user, page };
}

async function fillCard(page: Page, category: string) {
  await page.getByLabel('Company', { exact: true }).fill('Acme');
  await page.getByLabel('City', { exact: true }).fill('Pune');
  await page.getByLabel('Business category').fill(category);
  await page.getByLabel('What can you help with?').fill('Sales');
  await page.getByLabel('What are you looking for?').fill('Design');
  await page.getByLabel('Booking link').fill('https://cal.com/founder');
  await page.getByRole('button', { name: 'Claim my seat' }).click();
}

test('claim a seat, get a taken one, ask for a 1:1, accept, leave', async ({ browser }) => {
  const riya = await open(browser, 'Riya');
  await riya.page.getByRole('button', { name: 'Claim my seat' }).click();
  await expect(riya.page.locator('#company-error')).toHaveText('Add your company.');
  await fillCard(riya.page, 'B2B Marketing Agencies');
  await expect(
    riya.page.getByText('You hold the B2B Marketing Agencies seat in Pune.'),
  ).toBeVisible();
  await expect(riya.page.getByText('Nobody else has joined yet.')).toBeVisible();
  await expect(riya.page.getByLabel('Invite link')).toHaveValue('http://localhost:3100');

  const omar = await open(browser, 'Omar');
  await expect(omar.page.getByText('1 founder has a seat')).toBeVisible();
  await expect(omar.page.getByText('Riya')).toHaveCount(0);
  await fillCard(omar.page, 'b2b marketing agency');
  await expect(omar.page.locator('#category-error')).toHaveText(
    "The 'b2b marketing agency' seat in Pune is taken. Pick a more specific category.",
  );
  await omar.page.getByRole('button', { name: 'Marketing for clinics' }).click();
  await omar.page.getByRole('button', { name: 'Claim my seat' }).click();
  await expect(
    omar.page.getByText('You hold the Marketing for clinics seat in Pune.'),
  ).toBeVisible();

  await omar.page.getByRole('button', { name: 'Ask Riya for a 1:1' }).click();
  await expect(omar.page.getByLabel('Your note')).toHaveValue(
    "Hi Riya, I'd love 20 minutes to swap notes on Marketing for clinics.",
  );
  await omar.page.getByLabel('Your note').fill('A secret plan.');
  await omar.page.getByRole('button', { name: 'Send request' }).click();
  await expect(omar.page.getByText('You asked for a 1:1.')).toBeVisible();
  await expect(omar.page.getByRole('link', { name: 'Book a time' })).toHaveCount(0);

  const emails = async (): Promise<FakeEmail[]> =>
    (await fetch(`${FAKE_SES_URL}/test/emails`)).json();
  await expect.poll(async () => (await emails()).length, { timeout: 20_000 }).toBe(1);
  const [email] = await emails();
  expect(email.FromEmailAddress).toBe('FlareFlo <club@flaretechnologies.in>');
  expect(email.Destination.ToAddresses).toEqual([riya.email]);
  expect(email.Content.Simple.Subject.Data).toBe('Omar from Acme would like a 1:1');
  expect(email.Content.Simple.Body.Text.Data).toContain('A secret plan.');

  // A third founder gets neither the note nor anyone's email, not even in the page's data.
  const mei = await open(browser, 'Mei');
  await fillCard(mei.page, 'Tax');
  await expect(mei.page.getByRole('heading', { name: 'Founders in the club (2)' })).toBeVisible();
  const html = await (await mei.page.request.get('/network')).text();
  expect(html).toContain('Marketing for clinics');
  for (const secret of ['A secret plan.', riya.email, omar.email]) {
    expect(html).not.toContain(secret);
  }

  await riya.page.reload();
  await expect(riya.page.getByText('A secret plan.')).toBeVisible();
  await riya.page.getByRole('button', { name: 'Accept Omar' }).click();
  await expect(riya.page.getByRole('link', { name: 'Book a time' }).first()).toHaveAttribute(
    'href',
    'https://cal.com/founder',
  );
  await omar.page.reload();
  await expect(omar.page.getByRole('link', { name: 'Book a time' })).toBeVisible();

  await riya.page.setViewportSize({ width: 360, height: 740 });
  const overflow = () => document.documentElement.scrollWidth - innerWidth;
  expect(await riya.page.evaluate(overflow)).toBeLessThanOrEqual(0);
  await omar.page.screenshot({ path: 'test-results/network-1280.png', fullPage: true });

  await riya.page.getByRole('button', { name: 'Leave the club' }).click();
  await riya.page.getByRole('dialog').getByRole('button', { name: 'Leave the club' }).click();
  await expect(riya.page.getByRole('heading', { name: 'Join the club' })).toBeVisible();
  await omar.page.getByLabel('Business category').fill('B2B marketing agency');
  await omar.page.getByRole('button', { name: 'Save my card' }).click();
  await expect(omar.page.getByText('You hold the B2B marketing agency seat')).toBeVisible();

  // FlareFlo's own team can free a seat. Nobody else can open that page.
  expect((await omar.page.request.get('/admin')).status()).toBe(404);
  const admin = await open(browser, 'Admin', ADMIN_EMAIL);
  await admin.page.goto('/admin');
  await admin.page.getByRole('button', { name: 'Free the Tax seat in Pune' }).click();
  await admin.page.getByRole('dialog').getByRole('button', { name: 'Free the seat' }).click();
  await expect(admin.page.getByText('The seat is free.')).toBeVisible();
  await mei.page.reload();
  await expect(mei.page.getByText('You have no seat right now.')).toBeVisible();
});
