/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend, type TestPerson } from './backend';

// Recruitment (12.12.2026): candidates from join@ with the CV and an AI summary, statuses, ratings, notes, positions
// and deletion on request (GDPR). The API is the in-memory fake of e2e/recruitmentBackend.ts; the people are made up.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const RECRUITER: TestPerson = { email: 'rita.recruiter@example.com', name: 'Rita Recruiter', role: 'user', apps: ['recruitment'] };
const section = (page: Page, title: string | RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { name: title }) });

test('an administrator works through an application from join@', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment');
  await expect(page.getByRole('heading', { name: 'Recruitment' })).toBeVisible();
  const row = page.getByRole('link', { name: /Jan Testowy/ });
  await expect(row).toContainText('Three years in B2B sales of food ingredients.');
  await expect(row).toContainText('Junior Trader');
  await row.click();

  await expect(section(page, 'Summary (AI)')).toContainText('English C1, German B2');
  await expect(section(page, 'Data protection (GDPR)')).toContainText('The data is kept while the recruitment goes on.');

  await page.getByLabel('Status').selectOption('interview');
  await expect(section(page, 'Jan Testowy').locator('span', { hasText: /^Interview$/ })).toBeVisible();
  await page.getByRole('button', { name: '4 stars' }).click();
  await expect(page.getByRole('button', { name: '4 stars' })).toHaveAttribute('aria-pressed', 'true');

  await page.getByLabel('New note').fill('Strong first interview.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(section(page, /^Notes/)).toContainText('Strong first interview.');

  // Opening the CV is noted in the history (who had access).
  const popup = page.waitForEvent('popup');
  await section(page, /^Files/).getByRole('button', { name: 'Open' }).click();
  await (await popup).close();
  await expect(section(page, 'History')).toContainText('Opened CV_Jan_Testowy.pdf');

  // Rejected: the time to keep the data starts (6 months).
  await page.getByLabel('Status').selectOption('rejected');
  await expect(section(page, 'Data protection (GDPR)')).toContainText(/The data is deleted on .* \(in 1\d\d days\)/);
  await page.getByLabel(/Consent to future recruitments/).click();
  await expect(page.getByLabel(/Consent to future recruitments/)).toBeChecked();
  await expect(section(page, 'Data protection (GDPR)')).toContainText(/\(in 3\d\d days\)/);
});

test('an administrator deletes a candidate who asked for it', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  await page.getByRole('button', { name: 'Delete now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/recruitment$/);
  await expect(page.getByText('No candidates yet.')).toBeVisible();
  expect(backend.recruitment.deletions).toEqual([{ reason: 'request' }]);
});

test('a recruiter adds a candidate by hand with the CV; no settings and no deleting', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment');
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add candidate' }).click();
  await page.getByLabel('Name').fill('Ewa Przykładowa');
  await page.getByLabel('E-mail').fill('ewa@example.com');
  await page.getByLabel('Position').selectOption({ label: 'Junior Trader' });
  await page.getByLabel('CV and other files').setInputFiles({ name: 'cv-ewa.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await page.locator('form').getByRole('button', { name: 'Add candidate' }).click();

  await expect(page.getByRole('heading', { name: 'Ewa Przykładowa' })).toBeVisible();
  await expect(section(page, 'Summary (AI)')).toContainText('Two years as a purchasing assistant.');
  await expect(section(page, /^Files/)).toContainText('cv-ewa.pdf');
  await expect(page.getByRole('button', { name: 'Delete now' })).toHaveCount(0);
  const create = backend.recruitment.posts.find((p) => p.action === 'create');
  expect(create).toMatchObject({ fullName: 'Ewa Przykładowa', email: 'ewa@example.com', positionId: '00000000-0000-4000-8000-00000000f001' });
});

test('positions: an administrator opens one; a recruiter only sees them', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment/positions');
  await page.getByLabel('Title').fill('Logistics Specialist');
  await page.getByRole('button', { name: 'Open position' }).click();
  await expect(page.getByText('Logistics Specialist')).toBeVisible();

  await backend.as(RECRUITER);
  await page.goto('/recruitment/positions');
  await expect(page.getByText('Junior Trader')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open position' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
});

test('without the permission Recruitment is not there', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/recruitment');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Recruitment' })).toHaveCount(0);
});
