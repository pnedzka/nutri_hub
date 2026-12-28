/// <reference lib="dom" />
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { BOARD, NEWCOMER, TRADER, startBackend, userId, type Backend } from './backend';

// Colleagues in the phone's contacts (Paweł 28.12.2026): "Add to contacts" on a person's card and in the notification
// that they joined, "Download all contacts" on Team.

let backend: Backend;
const nina = userId(NEWCOMER);

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

/** The file the click gives, as text. */
async function fileOf(page: Page, click: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') };
}

test('a person from the directory goes to contacts, everyone in one file', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/team?view=list');
  const card = page.getByRole('listitem').filter({ hasText: 'nina.new@example.com' });
  const one = await fileOf(page, () => card.getByRole('button', { name: 'Add to contacts' }).click());
  expect(one.name).toBe('Nina-New.vcf');
  expect(one.text).toContain('FN:Nina New');
  expect(one.text).toContain('TEL;TYPE=CELL:+48600000000');
  await expect(page.getByText('Contact ready')).toBeVisible();

  const all = await fileOf(page, () => page.getByRole('button', { name: 'Download all contacts' }).click());
  expect(all.name).toBe('Nutri-Partners-contacts.vcf');
  expect(all.text.match(/BEGIN:VCARD/g)).toHaveLength(backend.people.length);
  await expect(page).toHaveURL(/\/team/);
});

test('@phone the notification that someone joined has the button and leads to their card', async ({ page }) => {
  await backend.as(TRADER);
  backend.notifications.push({
    id: 'j1', module: 'account', kind: 'account.joined', title: 'Nina New joined the Nutri Partners Intranet', body: 'Say hello! Their profile is in Team.',
    link: `/team?person=${nina}`, created_at: new Date().toISOString(), read_at: null, action: false, subject: null, resolved_at: null, resolved_by: null, actor_id: nina,
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  const panel = page.getByRole('dialog', { name: 'Notifications' });
  const file = await fileOf(page, () => panel.getByRole('button', { name: 'Add to contacts' }).click());
  expect(file.text).toContain('FN:Nina New');

  await panel.getByRole('button', { name: /Nina New joined/ }).click();
  const about = page.getByRole('complementary', { name: 'About Nina New' });
  await expect(about.getByRole('button', { name: 'Add to contacts' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('an administrator adds a person from User management, and a failure is said', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto(`/users/${nina}`);
  const file = await fileOf(page, () => page.getByRole('button', { name: 'Add to contacts' }).click());
  expect(file.name).toBe('Nina-New.vcf');
  backend.people = backend.people.filter((p) => p.id !== nina);
  await page.getByRole('button', { name: 'Add to contacts' }).click();
  await expect(page.getByText('This person no longer has an account.')).toBeVisible();
});
