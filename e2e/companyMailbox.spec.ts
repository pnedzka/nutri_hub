/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend, type TestPerson } from './backend';

/** Administration with "Edit user profiles" (Klaudia, Jadwiga): sizes up to 10 GB, above that an administrator approves. */
const OFFICE: TestPerson = { email: 'ola.office@example.com', name: 'Ola Office', role: 'user', apps: ['edit-users'], department: 'Administration' };

// The company mailbox on dhosting (14.12.2026): how full it is on My profile and in User management → Edit, a warning
// from 85%, and the size, which only administrators change. The stand-in server (e2e/backend.ts) keeps the mailboxes.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

test('My profile warns when the own mailbox is filling up, without the size choice', async ({ page }) => {
  backend.companyMailboxes.set(TRADER.email, { usedMb: 4608, quotaMb: 5120, unlimited: false });
  await backend.as(TRADER);
  await page.goto('/profile');
  await expect(page.getByTestId('mailbox-usage')).toContainText('4.5 GB used of 5 GB');
  await expect(page.getByTestId('mailbox-usage')).toContainText('90%');
  await expect(page.getByRole('alert').filter({ hasText: 'The mailbox is filling up.' })).toBeVisible();
  await expect(page.getByLabel('Mailbox size')).toHaveCount(0);
});

test('without a company mailbox the card is not shown', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Contact details' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Company mailbox' })).toHaveCount(0);
});

test('an administrator sees how full a colleague\'s mailbox is in Edit and changes its size', async ({ page }) => {
  backend.companyMailboxes.set(TRADER.email, { usedMb: 4966, quotaMb: 5120, unlimited: false });
  await backend.as(BOARD);
  const id = backend.people.find((p) => p.email === TRADER.email)!.id;
  await page.goto(`/users/${id}`);
  await expect(page.getByTestId('mailbox-usage')).toContainText('97%');
  await expect(page.getByRole('alert').filter({ hasText: 'almost full' })).toContainText(`${TRADER.name} and Administration got a warning.`);
  const size = page.getByLabel('Mailbox size');
  await expect(size).toHaveValue('5');
  await expect(page.getByRole('button', { name: 'Change size' })).toBeDisabled();
  await size.selectOption('10');
  await page.getByRole('button', { name: 'Change size' }).click();
  await expect(page.getByTestId('mailbox-usage')).toContainText('of 10 GB');
  await expect(page.getByRole('alert').filter({ hasText: 'almost full' })).toHaveCount(0);
  expect(backend.mailboxSizeChanges).toEqual([{ user: id, size: '10' }]);
});

test('Administration sets up to 10 GB at once; a bigger size waits for an administrator, who approves it', async ({ page }) => {
  backend.companyMailboxes.set(TRADER.email, { usedMb: 4608, quotaMb: 5120, unlimited: false });
  const id = backend.people.find((p) => p.email === TRADER.email)!.id;
  await backend.as(OFFICE);
  await page.goto(`/users/${id}`);
  const size = page.getByLabel('Mailbox size');
  await size.selectOption('10');
  await page.getByRole('button', { name: 'Change size' }).click();
  await expect(page.getByTestId('mailbox-usage')).toContainText('of 10 GB');

  await expect(size.locator('option', { hasText: '20 GB' })).toHaveText('20 GB – needs an administrator');
  await size.selectOption('20');
  await page.getByRole('button', { name: 'Ask an administrator' }).click();
  await expect(page.getByTestId('mailbox-size-request')).toContainText('Ola Office asked for 20 GB');
  await expect(page.getByTestId('mailbox-usage')).toContainText('of 10 GB');
  await expect(page.getByRole('button', { name: 'Approve 20 GB' })).toHaveCount(0);

  await backend.as(BOARD);
  await page.goto(`/users/${id}`);
  await page.getByRole('button', { name: 'Approve 20 GB' }).click();
  await expect(page.getByTestId('mailbox-usage')).toContainText('of 20 GB');
  await expect(page.getByTestId('mailbox-size-request')).toHaveCount(0);
  expect(backend.mailboxSizeChanges).toEqual([
    { user: id, size: '10' },
    { user: id, size: '20' },
    { user: id, decision: 'approve' },
  ]);
});
