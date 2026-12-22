import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import { startBackend, TRADER, type Backend, type TestPerson } from './backend';
import { monthAgo } from './toolInvoicesBackend';

// Tool invoices (/tool-invoices, 22.12.2026): administration downloads the invoices of the online tools itself.

const OFFICE: TestPerson = { email: 'olga.office@example.com', name: 'Olga Office', role: 'user', apps: ['tool-invoices'] };
const PDF = { name: 'bill.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 uploaded') };

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await backend.as(OFFICE);
});

test('administration downloads one invoice and the whole month @phone', async ({ page }) => {
  await page.goto('/tool-invoices');
  await expect(page.getByText('2 of 3 monthly tools have an invoice')).toBeVisible();
  await expect(page.getByText('Together: €40.50')).toBeVisible();

  const crm = page.getByRole('listitem', { name: 'Acme CRM' });
  await expect(crm.getByText('Ready')).toBeVisible();
  const [one] = await Promise.all([page.waitForEvent('download'), crm.getByRole('button', { name: 'Download Invoice TEST-1, Acme CRM' }).click()]);
  expect(one.suggestedFilename()).toBe(`${monthAgo(0)} Acme CRM invoice TEST-1.pdf`);
  expect(readFileSync(await one.path(), 'utf8')).toBe('%PDF-1.4 a test invoice');

  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (2)' }).click()]);
  expect(zip.suggestedFilename()).toBe(`Tool invoices ${monthAgo(0)}.zip`);
  expect(Object.keys(unzipSync(readFileSync(await zip.path())))).toEqual([`${monthAgo(0)} Acme CRM invoice TEST-1.pdf`, `${monthAgo(0)} Acme CRM invoice TEST-2.pdf`]);

  await expect(page.getByRole('link', { name: 'Open Invoice TEST-3, Flowly' })).toHaveAttribute('href', 'https://pay.example/receipt/3');
  // Nothing sticks out sideways, also on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('a missing invoice is uploaded', async ({ page }) => {
  await page.goto('/tool-invoices');
  const notes = page.getByRole('listitem', { name: 'Notewise' });
  await expect(notes.getByText('Not yet')).toBeVisible();
  await expect(notes.getByRole('link', { name: 'Billing page' })).toHaveAttribute('href', 'https://notewise.example/billing');
  await notes.getByRole('button', { name: 'Upload an invoice of Notewise' }).click();
  const dialog = page.getByRole('dialog', { name: 'Upload an invoice' });
  await dialog.getByLabel('PDF file').setInputFiles({ ...PDF, buffer: Buffer.from('not a pdf') });
  await dialog.getByLabel('Amount').fill('1 249,50');
  await dialog.getByRole('button', { name: 'Upload' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose a PDF file.');
  await dialog.getByLabel('PDF file').setInputFiles(PDF);
  await dialog.getByRole('button', { name: 'Upload' }).click();
  await expect(notes.getByText('€1,249.50')).toBeVisible();
  await expect(notes.getByText('Ready')).toBeVisible();
});

test('the PDF of an older e-mail is added in the month before', async ({ page }) => {
  await page.goto('/tool-invoices');
  await page.getByRole('button', { name: 'Previous month' }).click();
  const crm = page.getByRole('listitem', { name: 'Acme CRM' });
  await expect(crm.getByText('PDF missing')).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Flowly' }).getByText('No invoice')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  await crm.getByRole('button', { name: /Upload the PDF of/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Upload the PDF' });
  await expect(dialog.getByText('office@example.com')).toBeVisible();
  await dialog.getByLabel('PDF file').setInputFiles(PDF);
  await dialog.getByRole('button', { name: 'Upload' }).click();
  await expect(crm.getByText('Ready')).toBeVisible();
});

test('an invoice is corrected and removed, a tool is added', async ({ page }) => {
  await page.goto('/tool-invoices');
  const crm = page.getByRole('listitem', { name: 'Acme CRM' });
  await crm.getByRole('button', { name: 'Actions for Invoice TEST-2, Acme CRM' }).click();
  await page.getByRole('menuitem', { name: 'Remove from the list' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(crm.getByText('Invoice TEST-2')).toHaveCount(0);
  await crm.getByRole('button', { name: 'Actions for Invoice TEST-1, Acme CRM' }).click();
  await page.getByRole('menuitem', { name: 'Edit details' }).click();
  await page.getByRole('dialog').getByLabel('Number').fill('TEST-9');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(crm.getByText('Invoice TEST-9')).toBeVisible();

  await page.getByRole('navigation', { name: 'Tool invoices' }).getByRole('link', { name: 'Tools' }).click();
  await page.getByRole('button', { name: 'Add a tool' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a tool' });
  await dialog.getByLabel('Name').fill('Voicely');
  // What is picked up from the mailboxes is an administrator's decision (review of PR 456).
  await expect(dialog.getByLabel('Words that recognise the e-mail')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Voicely')).toBeVisible();
  await expect(page.getByText('Not looked for in e-mails, upload by hand.')).toHaveCount(2);
});

test('an administrator sets how e-mails are recognised, but not with a word of every invoice', async ({ page }) => {
  await backend.as({ ...OFFICE, role: 'admin' });
  await page.goto('/tool-invoices/tools');
  await page.getByRole('button', { name: 'Add a tool' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a tool' });
  await dialog.getByLabel('Name').fill('Voicely');
  await dialog.getByLabel('Words that recognise the e-mail').fill('pdf');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('"pdf" is in too many e-mails');
  await dialog.getByLabel('Words that recognise the e-mail').fill('Voicely, billing@voicely.example');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Recognised by: voicely, billing@voicely.example')).toBeVisible();
});

test('is closed to people without the permission', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/tool-invoices');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: 'Tool invoices' })).toHaveCount(0);
});
