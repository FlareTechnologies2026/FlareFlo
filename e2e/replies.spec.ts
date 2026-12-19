import { expect, test } from '@playwright/test';
import { ObjectId } from 'mongodb';
import { db, signInAs } from './db';
import { FAKE_GOOGLE_URL } from './fake-google';
import { FAKE_ZOHO_URL } from './fake-zoho';

test('turn on tracking, read and sort replies, and save one to Zoho', async ({ page, context }) => {
  const { userId } = await signInAs(context, 'Riya');
  await page.goto('/settings');
  const user = await db().collection('users').findOne({ _id: userId });
  const workspaceId = user!.defaultWorkspaceId as ObjectId;

  await page.goto('/replies');
  await expect(page.getByText('Connect Gmail first')).toBeVisible();
  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await expect(page.getByText('reads only conversations it started')).toBeVisible();

  const address = (who: string) => `${who}-${workspaceId}@x.example`;
  const now = new Date();
  const both = { workspaceId, kind: 'customer', createdAt: now, updatedAt: now };
  const answers: [who: string, words: string][] = [
    ['Nora', 'Maybe later this year'],
    ['Tim', 'I&#39;m interested <b>now</b>, tell me more'],
    ['Max', 'Please remove me'],
    ['Quiet', ''],
  ];
  for (const [who, words] of answers) {
    const leadId = new ObjectId();
    await db()
      .collection('leads')
      .insertOne({
        ...both,
        _id: leadId,
        source: 'manual',
        name: `${who} Hunt`,
        company: 'Example',
        email: address(who.toLowerCase()),
        status: 'contacted',
      });
    const threadId = `${who}-${workspaceId}`;
    await db()
      .collection('queueitems')
      .insertOne({
        ...both,
        leadId,
        batchId: new ObjectId(),
        subject: 'Hi',
        body: 'Hi',
        to: address(who.toLowerCase()),
        status: 'sent',
        mailboxUserId: userId,
        gmailThreadId: threadId,
        gmailMessageId: 'ours',
        deliveredAt: now,
      });
    await fetch(`${FAKE_GOOGLE_URL}/test/thread`, {
      method: 'POST',
      body: JSON.stringify({
        threadId,
        from: `${who} Hunt <${address(who.toLowerCase())}>`,
        words,
      }),
    });
  }

  // Google must be asked for reading only, and the check starts by itself.
  const asked = page.waitForRequest((request) => request.url().includes('/o/oauth2/v2/auth'));
  await page.getByRole('button', { name: 'Turn on reply tracking' }).click();
  const scope = new URL((await asked).url()).searchParams.get('scope');
  expect(scope).toContain('gmail.readonly');
  expect(scope).not.toContain('gmail.compose');
  await expect(page.getByText('Reply tracking is on.')).toBeVisible();

  const replies = page.getByRole('article');
  await expect(replies).toHaveCount(3, { timeout: 25_000 });
  await expect(page.getByText(/Checked .+ · replies from the 4 people you emailed/)).toBeVisible();
  await expect(replies.first()).toContainText("I'm interested <b>now</b>, tell me more");
  const max = page.getByRole('article', { name: 'Reply from Max Hunt' });
  await expect(max.getByRole('combobox')).toHaveValue('unsubscribe');
  await expect(max).toContainText('On your do-not-contact list');

  await page.getByLabel('Tag for Nora Hunt').selectOption('referral');
  await expect(page.getByLabel('Tag for Nora Hunt')).toHaveValue('referral');
  await page.getByLabel('Show').selectOption('referral');
  await expect(replies).toHaveCount(1);
  await page.goto('/replies');
  await expect(page.getByLabel('Tag for Nora Hunt')).toHaveValue('referral');

  // Zoho isn't connected yet, so saving leads to Settings.
  const tim = page.getByRole('article', { name: 'Reply from Tim Hunt' });
  await tim.getByRole('button', { name: 'Save to Zoho CRM' }).click();
  await page.getByRole('button', { name: 'Open Settings' }).click();
  await expect(page.getByLabel('Where is your Zoho account?')).toHaveValue('in');
  await page.getByRole('button', { name: 'Connect Zoho CRM' }).click();
  await expect(page.getByText('Zoho CRM is connected.')).toBeVisible();
  await page.getByLabel('Add interested replies to Zoho automatically').click();
  await expect(page.getByText('This starts with the next reply.')).toBeVisible();

  await page.goto('/replies');
  await tim.getByRole('button', { name: 'Save to Zoho CRM' }).click();
  await expect(tim.getByRole('link', { name: 'Saved in Zoho CRM' })).toHaveAttribute(
    'href',
    /^https:\/\/crm\.zoho\.in\/crm\/tab\/Leads\/\d+$/,
  );
  const leads: { Email: string }[] = await (await fetch(`${FAKE_ZOHO_URL}/test/leads`)).json();
  expect(leads.filter((lead) => lead.Email === address('tim'))).toHaveLength(1);

  await page.screenshot({ path: 'test-results/replies.png', fullPage: true });
  await page.setViewportSize({ width: 360, height: 740 });
  const overflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  expect(await overflow()).toBe(0);
  await page.screenshot({ path: 'test-results/replies-360.png', fullPage: true });
  await page.goto('/settings');
  expect(await overflow()).toBe(0);

  // Turning it off leaves sending connected.
  await page.getByRole('button', { name: 'Turn it off' }).click();
  await expect(page.getByText('Reply tracking is off. Sending still works.')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('#tools').screenshot({ path: 'test-results/tools.png' });
  await page.goto('/replies');
  await expect(page.getByRole('button', { name: 'Turn on reply tracking' })).toBeVisible();
  await expect(replies).toHaveCount(3);
});
