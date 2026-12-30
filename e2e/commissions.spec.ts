/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { ADMINISTRATION, BOARD, TRADER, startBackend, type Backend } from './backend';
import { BOARD_DATA } from './sales.fixture';
import { ALICE } from './commissionsBackend';

// Quarterly commissions (Paweł 30.12.2026): an administrator checks every trader's transactions, asks administration
// and approves; administration answers; a trader sees only the own estimate. All data are made up.

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const KIM = { ...ADMINISTRATION, apps: ['commissions'] };

test('an administrator checks the transactions, asks, gets an answer and approves the quarter', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales/commissions');
  await expect(page.getByText('Waiting for approval')).toBeVisible();
  await expect(page.getByText('0 of 2', { exact: true })).toBeVisible();
  const alice = page.getByRole('row', { name: /Alice Alpha/ });
  await expect(alice).toContainText('41 000.00 EUR');
  await expect(alice).toContainText('2 100.00 EUR');
  await expect(alice).toContainText('9 030.00 PLN');
  await expect(page.getByRole('row', { name: /Bob Beta/ })).toContainText('Look closer');

  await alice.getByRole('link').click();
  await expect(page).toHaveURL(/\/sales\/commissions\/.+\?quarter=2027-01-01$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Alice Alpha' })).toBeVisible();
  const list = page.getByRole('list', { name: 'Transactions' });
  const first = list.getByRole('button', { name: /Sample Nutrition/ });
  await expect(first).toContainText('62 000.00 EUR');
  await expect(first).toContainText('4 000.00 EUR');
  await expect(first).toContainText('24 000.00 EUR');
  await first.click();
  await expect(list.getByText('Customs duty and fees')).toBeVisible();
  await expect(list.getByText('Sample Customs Agency · SC-3 · 4 Jan 2027')).toBeVisible();

  await list.getByRole('button', { name: 'Ask about this transaction' }).click();
  await page.getByLabel('Your question').fill('Is the duty of this delivery complete?');
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  await expect(list.getByText('Is the duty of this delivery complete?')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled();

  // Administration: only the commissions, no approval, but an answer.
  await backend.as(KIM);
  await page.goto('/sales/commissions');
  await expect(page.getByRole('row', { name: /Alice Alpha/ })).toContainText('1 to answer');
  await expect(page.getByRole('button', { name: 'Return for correction' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0);
  await page.getByRole('row', { name: /Alice Alpha/ }).getByRole('link').click();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await page.getByLabel('Your answer').fill('Yes, checked with the agency.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Yes, checked with the agency.')).toBeVisible();

  await backend.as(BOARD);
  await page.goto(`/sales/commissions/${ALICE}?quarter=2027-01-01`);
  await page.getByRole('button', { name: 'Mark as resolved' }).click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/^Approved by/)).toBeVisible();
  await page.goto('/sales/commissions');
  await expect(page.getByText('1 of 2', { exact: true })).toBeVisible();
  await page.getByRole('row', { name: /Bob Beta/ }).getByRole('link').click();
  await expect(page.getByText('1 sales invoice has no costs in NutriFlow, so it is not in the result.')).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approved for payment')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Withdraw the approval' })).toHaveCount(0);
});

test('an administrator returns the quarter with a note', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales/commissions');
  await page.getByRole('button', { name: 'Return for correction' }).click();
  await page.getByLabel('What should be corrected').fill('Transport of FS/TEST/2 is missing.');
  await page.getByRole('dialog').getByRole('button', { name: 'Return' }).click();
  await expect(page.getByText('Returned for correction', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Transport of FS\/TEST\/2 is missing/)).toBeVisible();
});

test('Sales performance alone does not open commissions, and a trader sees only the own amount', async ({ page }) => {
  await backend.as({ ...TRADER, name: 'Dana Director', apps: ['sales'], department: 'Board' });
  await page.route(/resource=sales(&|$)/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(BOARD_DATA) }));
  await page.goto('/sales/commissions');
  await expect(page).toHaveURL(/\/sales$/);
  await expect(page.getByRole('link', { name: 'Reports', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Commissions', exact: true })).toHaveCount(0);

  await backend.as({ ...TRADER, department: 'Trade' });
  await page.goto('/results');
  await expect(page.getByText('9 030.00 PLN')).toBeVisible();
  await expect(page.getByText(/The amount waits for approval/)).toBeVisible();
  await page.goto('/sales/commissions');
  await expect(page).toHaveURL(/\/$/);
});

test('commissions fit a phone @phone', async ({ page }) => {
  await backend.as(BOARD);
  for (const path of ['/sales/commissions', `/sales/commissions/${ALICE}`]) {
    await page.goto(path);
    await expect(page.getByText('Alice Alpha').filter({ visible: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});
