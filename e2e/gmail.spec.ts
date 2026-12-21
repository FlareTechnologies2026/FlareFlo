import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { ObjectId } from 'mongodb';
import { db, signInAs } from './db';
import { FAKE_GOOGLE_URL } from './fake-google';

async function setUp(page: Page, context: BrowserContext, count: number) {
  const { userId } = await signInAs(context, 'Riya');
  await page.goto('/settings');
  const user = await db().collection('users').findOne({ _id: userId });
  const workspaceId = user!.defaultWorkspaceId as ObjectId;
  const now = new Date();
  for (let i = 1; i <= count; i++) {
    const leadId = new ObjectId();
    const both = { workspaceId, kind: 'customer', createdAt: now, updatedAt: now };
    await db()
      .collection('leads')
      .insertOne({ ...both, _id: leadId, source: 'manual', name: `Tim ${i}`, status: 'queued' });
    await db()
      .collection('queueitems')
      .insertOne({
        ...both,
        leadId,
        batchId: new ObjectId(),
        linkedinNote: 'Hi',
        subject: `Idée ${i} ✓`,
        body: 'Hello there.',
        to: `tim${i}-${workspaceId}@x.example`,
        status: 'waiting',
        findingEmailAt: null,
      });
  }
  return { workspaceId };
}

const card = (page: Page, n: number) => page.getByRole('article', { name: `Message to Tim ${n}` });

const handedOver = async (workspaceId: ObjectId) => {
  const all: { how: string; raw: string }[] = await (
    await fetch(`${FAKE_GOOGLE_URL}/test/messages`)
  ).json();
  return all.filter((message) => message.raw.includes(`-${workspaceId}@`));
};

test('connect Gmail, save drafts, also ones approved before, and reconnect', async ({
  page,
  context,
}) => {
  const { workspaceId } = await setUp(page, context, 4);
  await page.getByLabel('Email footer').fill('Acme, 1 Main Street');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();

  await page.goto('/approvals');
  await expect(page.getByText('must be on our test list')).toBeVisible();
  await card(page, 1).getByRole('button', { name: 'Approve and save to Gmail' }).click();
  await expect(page.getByText('Nothing was sent.')).toBeVisible();

  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await expect(page.getByText('Gmail is connected.')).toBeVisible();
  await expect(page).toHaveURL('/approvals');
  expect(await handedOver(workspaceId)).toHaveLength(0);

  await page.getByRole('button', { name: 'Save 1 to drafts' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save them' }).click();
  await expect(page.getByText('On their way to Gmail.')).toBeVisible();
  await expect.poll(async () => (await handedOver(workspaceId)).length).toBe(1);

  await card(page, 2).getByRole('button', { name: 'Approve and save to Gmail' }).click();
  await expect(page.getByText('Saved to your Gmail drafts for Tim 2.')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('button', { name: 'Open in Gmail' })).toBeVisible();
  const [, second] = await handedOver(workspaceId);
  expect(second.how).toBe('draft');
  expect(second.raw).toContain('From: Riya <riya@acme.example>');
  expect(second.raw).toContain('Subject: =?UTF-8?');
  expect(second.raw.replace(/\r\n/g, '\n')).toContain('Hello there.\n\n--\nAcme, 1 Main Street');

  // The user ends the access in their Google account.
  await fetch(`${FAKE_GOOGLE_URL}/test/revoke`, { method: 'POST' });
  await card(page, 3).getByRole('button', { name: 'Approve and save to Gmail' }).click();
  await expect(page.getByText('Nothing was lost.')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Reconnect Gmail' }).click();
  await expect(page.getByText('Gmail is connected.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save 1 to drafts' })).toBeVisible();

  await page.goto('/settings');
  await expect(page.getByText('Emails go out from riya@acme.example.')).toBeVisible();
  await page
    .getByRole('region', { name: 'Gmail' })
    .getByRole('button', { name: 'Disconnect' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText('Gmail is disconnected.')).toBeVisible();
  expect(await db().collection('integrations').countDocuments({ workspaceId })).toBe(0);
});

test('sending right away asks first, spaces emails out, and can be paused', async ({
  page,
  context,
}) => {
  const { workspaceId } = await setUp(page, context, 3);
  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await expect(page.getByText('Gmail is connected.')).toBeVisible();
  await page.getByRole('radio', { name: 'Send right away' }).click();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('dialog')).toContainText('sends it from your Gmail');
  await page.getByRole('button', { name: 'Yes, send when I approve' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();

  await page.goto('/approvals');
  await page.getByRole('button', { name: 'Select all on this page' }).click();
  await page.getByRole('button', { name: 'Approve selected' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('3 of 3 approved.')).toBeVisible();
  await expect(page.getByText(/Sending 2 of 3 · next in ~\d+s/)).toBeVisible({ timeout: 20_000 });
  expect(await handedOver(workspaceId)).toHaveLength(1);
  await page.getByRole('button', { name: 'Pause sending' }).click();
  await expect(page.getByText('2 emails wait until you resume.')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test('someone else’s link back from Google connects nothing', async ({ page, context }) => {
  const { workspaceId } = await setUp(page, context, 0);
  await page.goto('/api/integrations/gmail/callback?code=stolen&state=made-up');
  await expect(page.getByText('opened in another browser')).toBeVisible();
  expect(await db().collection('integrations').countDocuments({ workspaceId })).toBe(0);
});

test('do-not-contact list: add, find and remove', async ({ page, context }) => {
  await setUp(page, context, 0);
  await page.getByLabel('Never write to').fill('tim@acme.example\nrival.example\n???');
  await page.getByRole('button', { name: 'Add to the list' }).click();
  await expect(page.getByText("Added 2. We couldn't read 1 line.")).toBeVisible();
  const list = page.getByRole('list', { name: 'Do not contact' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await page.getByLabel('Find on the list').fill('rival');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove rival.example' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove from the list' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(0);
});
