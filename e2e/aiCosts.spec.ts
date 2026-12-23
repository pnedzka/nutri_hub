import { expect, test } from '@playwright/test';
import { startBackend, type Backend, type TestPerson } from './backend';

// AI costs (/ai-costs, 23.12.2026): administrators see what AI costs, against a budget.

const ADMIN: TestPerson = { email: 'ada.admin@example.com', name: 'Ada Admin', role: 'admin', apps: [] };

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await backend.as(ADMIN);
});

const overflow = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;

test('an administrator sets a budget and sees how the month stands @phone', async ({ page }) => {
  await page.goto('/ai-costs');
  await expect(page.getByText('No budget yet, so nothing can warn you.')).toBeVisible();
  await expect(page.getByText('One Claude API key is not assigned to an area')).toBeVisible();
  expect(await page.evaluate(overflow)).toBeLessThanOrEqual(0);

  await page.getByRole('link', { name: 'Set a budget' }).click();
  await page.getByRole('textbox', { name: /All AI spending/ }).fill('10');
  await page.getByRole('button', { name: 'Save budgets' }).click();
  await expect(page.getByText('Budgets saved.')).toBeVisible();
  expect(await page.evaluate(overflow)).toBeLessThanOrEqual(0);

  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByText(/^Over the budget by [\d ]+/)).toBeVisible();
  await expect(page.getByText(/^All AI spending: over the budget for/)).toBeVisible();
  await expect(page.getByRole('meter', { name: 'Budget for everything' })).toHaveAttribute('aria-valuemax', '10');
});

test('an area opens into its workflows, and a month can be chosen in the chart', async ({ page }) => {
  await page.goto('/ai-costs');
  const areas = page.getByRole('region', { name: 'Every area in detail' });
  await areas.getByRole('button', { name: /n8n automations/ }).click();
  await expect(areas.getByText('Morning report')).toBeVisible();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByText(/^Spent in /)).toBeVisible();
  await expect(page).toHaveURL(/month=\d{4}-\d{2}/);
  const months = page.getByRole('region', { name: 'Six months' });
  await months.getByRole('button', { name: 'Show table' }).click();
  await expect(months.getByRole('row')).toHaveCount(7);
});

test('a key and a tool are put where they belong', async ({ page }) => {
  await page.goto('/ai-costs/setup');
  await page.getByLabel('Area of spare-key').selectOption('HubSpot owner lookup');
  await expect(page.getByText('spare-key assigned.')).toBeVisible();
  await page.getByLabel('Acme CRM counts as').selectOption('AI subscriptions');
  await expect(page.getByText('Acme CRM saved.')).toBeVisible();
  expect(backend.aiCosts.sources.find((s) => s.ref === 'key-lookup')!.area).toBe('owner-lookup');
  expect(backend.aiCosts.tools.find((t) => t.id === 5)!.group).toBe('ai');
});

test('only administrators open it', async ({ page }) => {
  await backend.as({ ...ADMIN, role: 'user', apps: ['tool-invoices'] });
  await page.goto('/ai-costs');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: /AI costs/ })).toHaveCount(0);
});
