import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { ObjectId } from 'mongodb';
import { db, signInAs } from './db';

/** A workspace with scored leads, ready for writing. Person 1 has an email in Apollo. */
async function setUp(page: Page, context: BrowserContext, leadCount: number, email = '') {
  const { userId } = await signInAs(context, 'Riya');
  await page.goto('/settings');
  await page.getByLabel('Booking link').fill('https://cal.com/riya');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page.getByLabel('Apollo API key').fill('good');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Apollo is connected.')).toBeVisible();
  const user = await db().collection('users').findOne({ _id: userId });
  const workspaceId = user!.defaultWorkspaceId as ObjectId;
  const now = new Date();
  await db()
    .collection('icps')
    .insertOne({
      workspaceId,
      sell: 'Outreach',
      titles: ['CEO'],
      industries: [],
      places: [],
      sizes: [],
      signals: [],
      exclude: [],
      problem: '',
      proof: '',
      bookingUrl: '',
    });
  await db()
    .collection('leads')
    .insertMany(
      Array.from({ length: leadCount }, (_, i) => ({
        workspaceId,
        kind: 'customer',
        source: 'apollo',
        apolloId: String(i + 1),
        name: `Person${i + 1} T.`,
        title: 'CEO',
        company: `Company ${i + 1}`,
        domain: '',
        location: '',
        linkedinUrl: '',
        email,
        emailStatus: '',
        score: 'hot',
        scoreRank: 0,
        why: 'Good fit.',
        status: 'new',
        scoreRequestedAt: null,
        scoreFailed: false,
        writingBatchId: null,
        createdAt: now,
        updatedAt: now,
      })),
    );
  return { workspaceId };
}

async function write(page: Page, count: number) {
  await page.goto('/leads');
  await page.getByRole('button', { name: 'Select hot and warm' }).click();
  await page.getByRole('button', { name: `Write messages for ${count} selected` }).click();
  await expect(page).toHaveURL(/\/approvals/, { timeout: 40_000 });
}

const card = (page: Page, n: number) =>
  page.getByRole('article', { name: new RegExp(`^Message to Person${n} `) });

test('write 20 messages, edit, find an email, skip and approve', async ({ page, context }) => {
  const { workspaceId } = await setUp(page, context, 20);
  await write(page, 20);
  await expect(page.getByRole('article')).toHaveCount(20);
  await expect(page.getByRole('link', { name: 'Approve 20 waiting' })).toBeVisible();

  const items = await db().collection('queueitems').find({ workspaceId }).toArray();
  for (const item of items) {
    expect(item.linkedinNote.length).toBeLessThanOrEqual(300);
    expect(item.linkedinNote).not.toContain('http');
    expect(item.body).toContain('https://cal.com/riya');
  }

  const first = card(page, 1);
  await first.getByRole('button', { name: /Find their email/ }).click();
  await expect(page.getByRole('dialog')).toContainText('This uses 1 Apollo credit.');
  await page.getByRole('dialog').getByRole('button', { name: 'Find email' }).click();
  await expect(first.getByLabel('Email to')).toHaveValue('person1@company.example');
  await expect(first.getByRole('heading', { name: 'Person1 Test' })).toBeVisible();
  await expect(first.getByRole('link', { name: 'Open their LinkedIn' })).toHaveAttribute(
    'href',
    'https://www.linkedin.com/in/person1',
  );

  const second = card(page, 2);
  await second.getByRole('button', { name: /Find their email/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Find email' }).click();
  await expect(second.getByText('Apollo has no email for this person.')).toBeVisible();

  // Approving right after typing must keep the edit.
  await first.getByLabel('Subject').fill('Edited subject');
  await first.getByRole('button', { name: 'Approve and save to Gmail' }).dblclick();
  await expect(page.getByText('Nothing was sent.')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(19);
  expect(
    await db()
      .collection('queueitems')
      .findOne({ workspaceId, to: { $ne: '' } }),
  ).toMatchObject({
    subject: 'Edited subject',
    status: 'approved_pending_delivery',
  });

  await second.getByLabel('LinkedIn note').fill('x'.repeat(301));
  await expect(second.getByText('301/300')).toBeVisible();
  await expect(second.getByText('Saved', { exact: true })).toBeVisible();
  await second.getByLabel('Email to').fill('nope');
  await second.getByRole('button', { name: /^Approve/ }).click();
  await expect(second.getByText('Enter a valid email address.')).toBeVisible();

  await card(page, 3).getByRole('button', { name: 'Approve (LinkedIn only)' }).click();
  await card(page, 4).getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('article')).toHaveCount(17);
  await page.getByRole('checkbox', { name: /Person5 / }).click();
  await page.getByRole('checkbox', { name: /Person6 / }).click();
  await page.getByRole('button', { name: 'Approve selected' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('2 messages approved.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Approve 15 waiting' })).toBeVisible();

  await page.getByRole('link', { name: 'Show done (5)' }).click();
  await expect(page.getByText('Approved, waiting for Gmail')).toBeVisible();
  await expect(page.getByText('Skipped', { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 360, height: 740 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test('skip review asks once after writing, then approves everyone with an email', async ({
  page,
  context,
}) => {
  const { workspaceId } = await setUp(page, context, 2, 'same@company.example');
  await page.goto('/approvals');
  await page.getByText('Skip review', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Skip review' })).toBeChecked();
  await write(page, 2);
  await expect(page.getByRole('dialog')).toContainText('Skip review is on. Save 2 drafts?');
  await page.getByRole('dialog').getByRole('button', { name: 'Approve all' }).click();
  await expect(page.getByText('2 messages approved.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nothing waiting' })).toBeVisible();
  expect(
    await db().collection('auditlogs').findOne({ workspaceId, action: 'messages.bulk_approved' }),
  ).toMatchObject({ details: { via: 'auto', count: 2 } });
});

test('a member can edit and skip, but sees no way to approve', async ({ page, context }) => {
  const { workspaceId } = await setUp(page, context, 1);
  await write(page, 1);
  await db()
    .collection('memberships')
    .updateOne({ workspaceId }, { $set: { role: 'member' } });
  await page.reload();
  await expect(card(page, 1).getByText('Your founder or an admin approves this.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Approve/ })).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await card(page, 1).getByLabel('Subject').fill('Better');
  await expect(card(page, 1).getByText('Saved', { exact: true })).toBeVisible();
  await card(page, 1).getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing waiting' })).toBeVisible();
});
