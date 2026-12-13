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
  const row = page.getByRole('link', { name: /Jan Testowy/ }).first();
  await expect(row).toContainText('Three years in B2B sales of food ingredients.');
  await expect(row).toContainText('Junior Trader');
  await row.click();

  await expect(section(page, 'Summary (AI)')).toContainText('English C1, German B2');
  await expect(section(page, 'Data protection (GDPR)')).toContainText('The data is kept while the recruitment goes on.');

  await page.getByLabel('Status', { exact: true }).selectOption('interview');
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
  await page.getByLabel('Status', { exact: true }).selectOption('rejected');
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
  await expect(page.getByRole('link', { name: /Jan Testowy/ })).toHaveCount(1);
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

test('two cards of the same person become one (stage 2)', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  const hint = page.getByText('May be the same person').locator('..');
  await expect(hint).toContainText('jan.t@example.org');
  await hint.getByRole('button', { name: 'Merge into this card' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Merge' }).click();
  await expect(page.getByText('May be the same person')).toHaveCount(0);
  await expect(section(page, /^Files \(2\)/)).toContainText('CV_2026.pdf');
  await expect(section(page, 'Jan Testowy')).toContainText('2 e-mails');
  await expect(section(page, 'History')).toContainText('Merged: another application of');

  await page.goto('/recruitment');
  await expect(page.getByRole('link', { name: /Jan Testowy/ })).toHaveCount(1);
  await expect(page.getByRole('link', { name: /Jan Testowy/ })).toContainText('×2');
});

test('an e-mail to the candidate from a template sets the status (stage 2)', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  const mail = section(page, /^E-mails to the candidate/);
  await mail.getByLabel('Template').selectOption({ label: 'Rejection (EN)' });
  await expect(mail.getByLabel('E-mail')).toHaveValue(/^Hi Jan,\n\nThank you for applying for Junior Trader\./);
  await expect(mail.getByLabel('E-mail')).toHaveValue(/Rita Recruiter$/);
  await expect(mail.getByLabel('Then set the status')).toHaveValue('rejected');
  await mail.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  await expect(mail).toContainText('E-mails to the candidate (1)');
  await expect(section(page, 'Jan Testowy').locator('span', { hasText: /^Rejected$/ })).toBeVisible();
  expect(backend.recruitment.sent).toEqual([{ to: 'jan.testowy@example.com', subject: 'Your application to Nutri Partners', body: expect.stringContaining('We will not continue this time.') }]);

  // Without a position {position} has to be written in before sending.
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c002');
  const other = section(page, /^E-mails to the candidate/);
  await other.getByLabel('Template').selectOption({ label: 'Interview invitation (EN)' });
  await expect(other).toContainText('Fill in {position} before sending.');
  await expect(other.getByRole('button', { name: 'Send' })).toBeDisabled();
  const body = other.getByLabel('E-mail');
  await body.fill((await body.inputValue()).replace('{position}', 'the Logistics Specialist role'));
  await expect(other.getByRole('button', { name: 'Send' })).toBeEnabled();
});

test('Recruitment administration keeps the e-mail templates (stage 2)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment/settings');
  const templates = section(page, 'E-mail templates');
  await expect(templates).toContainText('Interview invitation (EN)');
  await templates.getByRole('button', { name: 'New template' }).click();
  await templates.getByLabel('Name').fill('Offer (EN)');
  await templates.getByLabel('Subject').fill('Our offer');
  await templates.getByLabel('After sending, set the status').selectOption('offer');
  await templates.getByRole('button', { name: 'Save' }).click();
  await expect(templates).toContainText('Offer (EN)');
  await expect(templates).toContainText('sets Offer');
  expect(backend.recruitment.templates.find((t) => t.name === 'Offer (EN)')).toMatchObject({ subject: 'Our offer', setsStatus: 'offer' });
});
