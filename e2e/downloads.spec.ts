import { expect, test } from '@playwright/test';
import { startBackend, TRADER, type Backend, type TestPerson } from './backend';

// Downloads (/downloads, 28.12.2026): everyone downloads company files, people with "Manage downloads" add them.

const MANAGER: TestPerson = { email: 'mia.manager@example.com', name: 'Mia Manager', role: 'user', apps: ['downloads-admin'] };

let backend: Backend;
let sent: string[];
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  sent = [];
  await page.route('http://supabase.test/storage/**', (route) => {
    const request = route.request();
    if (request.method() === 'PUT') {
      sent.push(new URL(request.url()).pathname);
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { Key: 'downloads/x' } });
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    return route.fulfill({ status: 200, headers: { 'content-disposition': 'attachment; filename="Letterhead.docx"' }, contentType: 'application/octet-stream', body: 'a test file' });
  });
});

test('everyone finds and downloads a file, without the tools to change it @phone', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/downloads');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Forms', 'Letterhead', 'Logos', 'Other files']);
  await expect(page.getByRole('button', { name: /Add a file|Actions for/ })).toHaveCount(0);
  await page.getByLabel('Search files').fill('letterhead docx');
  await expect(page.getByRole('region').getByRole('listitem')).toHaveCount(1);
  await expect(page).toHaveURL('/downloads?q=letterhead+docx');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download Letterhead' }).click()]);
  expect(file.suggestedFilename()).toBe('Letterhead.docx');
  await expect(page.getByRole('heading', { name: 'Downloads' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('is in the menu of everyone', async ({ page }) => {
  await backend.as({ ...TRADER, apps: [] });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Apps' }).getByRole('link', { name: 'Downloads' }).click();
  await expect(page.getByRole('listitem', { name: 'Travel expenses' })).toBeVisible();
});

test('a manager adds a file, puts in a new version and deletes it @phone', async ({ page }) => {
  await backend.as(MANAGER);
  await page.goto('/downloads');
  await page.getByRole('button', { name: 'Add a file' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a file' });
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose a file.');
  await dialog.getByLabel('File', { exact: true }).setInputFiles({ name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await expect(dialog.getByRole('alert')).toContainText('This type of file cannot be added');
  await dialog.getByLabel('File', { exact: true }).setInputFiles({ name: 'Envelope_C5.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(2048) });
  await expect(dialog.getByLabel('Name')).toHaveValue('Envelope C5');
  await dialog.getByLabel('Category').fill('Letterhead');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const row = page.getByRole('region', { name: 'Letterhead' }).getByRole('listitem', { name: 'Envelope C5' });
  await expect(row.getByText(/^PDF · 2 KB · .* · Mia Manager$/)).toBeVisible();
  expect(sent).toEqual(['/storage/v1/object/upload/sign/downloads/2048.pdf']);

  await row.getByRole('button', { name: 'Actions for Envelope C5' }).click();
  await page.getByRole('menuitem', { name: 'Edit or replace' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit or replace the file' });
  await edit.getByLabel('File', { exact: true }).setInputFiles({ name: 'New envelope.docx', mimeType: '', buffer: Buffer.alloc(4096) });
  // The name on the list stays when only the file changes.
  await expect(edit.getByLabel('Name')).toHaveValue('Envelope C5');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByText(/^DOCX · 4 KB/)).toBeVisible();

  await row.getByRole('button', { name: 'Actions for Envelope C5' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
});
