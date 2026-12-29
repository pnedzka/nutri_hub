import { expect, test, type Page } from '@playwright/test';
import { ADMINISTRATION, BOARD, startBackend, TRADER, userId, type Backend, type TestPerson } from './backend';

// Employee files (/employee-files, 29.12.2026): documents of each person, what is missing, what ends, who opens it.

const HR: TestPerson = { email: ADMINISTRATION.email, name: ADMINISTRATION.name, role: 'user', apps: ['employee-files', 'edit-users'] };
const pdf = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.alloc(2048) });
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

let backend: Backend;
let sent: string[];
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  sent = [];
  await page.route('http://supabase.test/storage/**', (route) => {
    const request = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (request.method() === 'PUT') {
      sent.push(new URL(request.url()).pathname);
      return route.fulfill({ status: 200, headers, json: { Key: 'x' } });
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    return route.fulfill({ status: 200, headers: { 'content-disposition': 'attachment; filename="Contract.pdf"' }, contentType: 'application/octet-stream', body: 'a test file' });
  });
});

test('shows who lacks what and filters by it @phone', async ({ page }) => {
  await backend.as(HR);
  await page.goto('/employee-files');
  const trader = page.getByRole('listitem', { name: TRADER.name });
  await expect(trader).toContainText('NDA: missing');
  await expect(trader).toContainText(/Contract: ends \d+ \w+ 20\d\d/);
  await expect(page.getByRole('listitem', { name: HR.name })).toContainText('Complete');
  await noSideScroll(page);
  await page.getByRole('button', { name: /^Ending soon \(1\)/ }).click();
  await expect(page).toHaveURL('/employee-files?show=expiring');
  await expect(page.getByRole('listitem', { name: HR.name })).toHaveCount(0);
  await trader.getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(TRADER.name);
  await page.goBack();
  await expect(page.getByRole('button', { name: /^Ending soon/ })).toHaveAttribute('aria-pressed', 'true');
});

test('adds the missing document and a new contract, then downloads one @phone', async ({ page }) => {
  await backend.as(HR);
  await page.goto(`/employee-files/${userId(TRADER)}`);
  const nda = page.getByRole('listitem', { name: 'NDA', exact: true });
  await expect(nda.getByText('Missing')).toBeVisible();
  await noSideScroll(page);

  await nda.getByRole('button', { name: 'Actions for NDA' }).click();
  await page.getByRole('menuitem', { name: 'Add a document' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a document' });
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose a file.');
  await dialog.getByLabel('File', { exact: true }).setInputFiles({ name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('x') });
  await expect(dialog.getByRole('alert')).toContainText('This type of file cannot be added');
  await dialog.getByLabel('File', { exact: true }).setInputFiles(pdf('NDA signed.pdf'));
  await expect(dialog.getByLabel('No end date')).toBeChecked();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(nda.getByText('Valid', { exact: true })).toBeVisible();
  expect(sent).toEqual(['/storage/v1/object/upload/sign/employee-files/2048.pdf']);

  // A contract asks for its end.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await dialog.getByLabel('Kind').selectOption('Contract');
  await dialog.getByLabel('File', { exact: true }).setInputFiles(pdf('Contract 2.pdf'));
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Enter until when it is valid');
  await dialog.getByLabel('Valid until').fill('2099-12-31');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const contract = page.getByRole('listitem', { name: 'Contract', exact: true });
  await expect(contract.getByText('Valid until 31 Dec 2099', { exact: true })).toBeVisible();
  await expect(contract.getByRole('listitem', { name: 'Contract until end.pdf' })).toContainText('earlier document');

  const [file] = await Promise.all([page.waitForEvent('download'), contract.getByRole('button', { name: 'Download Contract 2.pdf' }).click()]);
  expect(file.suggestedFilename()).toBe('Contract.pdf');
  await page.reload();
  await expect(page.getByRole('list', { name: 'History' }).getByRole('listitem').first()).toContainText('Downloaded: Contract');
});

test('marks a document as not needed and deletes one', async ({ page }) => {
  await backend.as(HR);
  await page.goto(`/employee-files/${userId(TRADER)}`);
  const nda = page.getByRole('listitem', { name: 'NDA', exact: true });
  await nda.getByRole('button', { name: 'Actions for NDA' }).click();
  await page.getByRole('menuitem', { name: 'Not needed for this person' }).click();
  await expect(nda.getByText('Not needed')).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Contract until end.pdf' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('listitem', { name: 'Contract', exact: true }).getByText('Missing')).toBeVisible();
});

test('changes what is required', async ({ page }) => {
  await backend.as(HR);
  await page.goto('/employee-files/requirements');
  await page.getByRole('button', { name: 'Actions for Medical certificate' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Required from').selectOption('Everyone');
  await dialog.getByLabel('Alert before the end (days)').fill('14');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('listitem', { name: 'Medical certificate' })).toContainText('Required from: everyone · alert 14 days before the end');
  await page.getByRole('link', { name: 'People', exact: true }).click();
  await expect(page.getByRole('listitem', { name: HR.name })).toContainText('Medical certificate: missing');
});

test('is on the account in User management and closed to everyone without the permission', async ({ page }) => {
  await backend.as(HR);
  await page.goto(`/users/${userId(TRADER)}`);
  await expect(page.getByRole('list', { name: 'Documents' })).toContainText('NDA');
  await page.getByRole('link', { name: 'Open the file' }).click();
  await expect(page).toHaveURL(`/employee-files/${userId(TRADER)}`);

  await backend.as({ ...HR, apps: ['edit-users', 'create-users', 'onboarding'] });
  await page.goto(`/users/${userId(TRADER)}`);
  await expect(page.getByRole('heading', { name: 'Contact details' })).toBeVisible();
  await expect(page.getByText('Employee file')).toHaveCount(0);
  await page.goto('/employee-files');
  await expect(page).toHaveURL('/');
});

test('opens for an administrator from the menu', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Apps' }).getByRole('link', { name: 'Employee files' }).click();
  await expect(page.getByRole('heading', { name: 'Employee files' })).toBeVisible();
});
