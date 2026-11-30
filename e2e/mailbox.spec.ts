/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend } from './backend';

// My profile → Team mailboxes (administrators): reading the history of a shared mailbox (office@, sales@…) once. The
// stand-in server (e2e/backend.ts) answers in two parts and accepts only the password "secret".

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

test('an administrator reads the history of a shared mailbox in parts, and can continue after an error', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/profile');
  const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Read history of a shared mailbox' }) });
  await expect(form).toBeVisible();
  // Only mailboxes nobody owns: purchase@ (Ada Admin) is not offered.
  const mailbox = form.getByLabel('Mailbox');
  await expect(mailbox.locator('option')).toHaveText(['office@example.com', 'sales@example.com']);
  await mailbox.selectOption('sales@example.com');
  await form.getByLabel('From').fill('2026-02-01');

  await form.getByLabel('Password of sales@example.com').fill('wrong');
  await form.getByRole('button', { name: 'Read history' }).click();
  await expect(form.getByText('The mail server did not accept this password.')).toBeVisible();

  await form.getByLabel('Password of sales@example.com').fill('secret');
  await form.getByRole('button', { name: 'Read history' }).click();
  await expect(page.getByText('25 older e-mails and 3 invoice files added from sales@example.com.')).toBeVisible();
  // The password is forgotten after reading; the second request continued from where the first one stopped.
  await expect(form.getByLabel('Password of sales@example.com')).toHaveValue('');
  expect(backend.sharedHistory.map((b) => [b.mailbox, b.since, b.cursor])).toEqual([
    ['sales@example.com', '2026-02-01', null],
    ['sales@example.com', '2026-02-01', null],
    ['sales@example.com', '2026-02-01', { folder: 'in', uid: 40 }],
  ]);
});

test('people who are not administrators do not see Team mailboxes', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Mailbox in the knowledge base' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Team mailboxes' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Read history of a shared mailbox' })).toHaveCount(0);
});
