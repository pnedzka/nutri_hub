/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { ADMINISTRATION, PARTNER, TRADER, startBackend, type Backend, type TestPerson } from './backend';

// "Edit user profiles" (edit-users, 25.11.2026): someone from administration opens User management and changes a
// colleague's contact details and manager, without roles, apps, passwords or account actions.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const EDITOR: TestPerson = { ...ADMINISTRATION, apps: ['edit-users'] };

test('with "Edit user profiles" a colleague\'s contact details and manager are changed in User management', async ({ page }) => {
  await backend.as(EDITOR);
  await page.goto('/users');
  await expect(page.getByRole('heading', { name: 'User management' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add user' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: /Role of/ })).toHaveCount(0);

  // The menu closes on scroll, so the button is scrolled into view before it is clicked.
  const actions = page.getByRole('button', { name: `Actions for ${TRADER.email}` }).locator('visible=true');
  await actions.scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);
  await actions.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Set a new password|Deactivate|Delete account/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Edit profile and history' }).click();

  await expect(page.getByRole('heading', { name: TRADER.name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Apps and access' })).toHaveCount(0);
  // Sales titles set targets and commission, so only administrators have them on the list (30.12.2026).
  const title = page.getByLabel('Job title', { exact: true });
  await expect(title.getByRole('option', { name: 'Logistics Specialist' })).toHaveCount(1);
  await expect(title.getByRole('option', { name: 'International Commodity Trader' })).toHaveCount(0);
  await title.selectOption('Other (type it)');
  await page.getByLabel('New job title').fill('Senior Trader');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => backend.accountChanges.find((c) => c.url === '/api/people')?.body).toMatchObject({ jobTitle: 'Senior Trader' });

  await page.getByLabel('Manager').selectOption({ label: PARTNER.name });
  await page.getByRole('button', { name: 'Save manager' }).click();
  await expect.poll(() => backend.accountChanges.find((c) => c.url === '/api/admin/users')?.body).toEqual({ id: expect.any(String), managerId: expect.any(String) });

  // Start date and buddy (25.12.2026): only what changed is sent.
  await page.getByLabel('Start date').fill('2027-01-04');
  await page.getByRole('button', { name: 'Save start date and buddy' }).click();
  await expect.poll(() => backend.accountChanges.findLast((c) => c.url === '/api/admin/users')?.body).toEqual({ id: expect.any(String), startDate: '2027-01-04' });
  await page.getByLabel('Buddy').selectOption({ label: PARTNER.name });
  await page.getByRole('button', { name: 'Save start date and buddy' }).click();
  await expect.poll(() => backend.accountChanges.findLast((c) => c.url === '/api/admin/users')?.body).toEqual({ id: expect.any(String), buddyId: expect.any(String) });
});

test('without the permission User management stays closed', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/users');
  await expect(page).toHaveURL(/\/$/);
});

test('"Set a new password" shows the password in a window to copy, open until the administrator closes it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await backend.as(PARTNER);
  await page.goto('/users');
  const actions = page.getByRole('button', { name: `Actions for ${TRADER.email}` }).locator('visible=true');
  await actions.scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);
  await actions.click();
  await page.getByRole('menuitem', { name: 'Set a new password' }).click();

  const dialog = page.getByRole('dialog', { name: `Set a new password for ${TRADER.email}?` });
  await expect(dialog).toBeVisible();
  const password = await dialog.getByLabel('New password').inputValue();
  expect(password).toMatch(/^[A-Za-z2-9]{14}$/);
  await dialog.getByRole('button', { name: 'Copy password' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(password);

  await dialog.getByRole('button', { name: 'Set password' }).click();
  const done = page.getByRole('dialog', { name: `New password set for ${TRADER.email}` });
  await expect(done).toBeVisible();
  await expect.poll(() => backend.accountChanges.find((c) => c.url === '/api/admin/users')?.body).toEqual({ id: expect.any(String), password });
  // Still there after the 4 s a toast used to last.
  await page.waitForTimeout(4500);
  await expect(done.getByLabel('New password')).toHaveValue(password);
  await done.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Deactivate asks in the hub\'s window: Cancel changes nothing, Deactivate sends the change', async ({ page }) => {
  await backend.as(PARTNER);
  await page.goto('/users');
  const open = async () => {
    const actions = page.getByRole('button', { name: `Actions for ${TRADER.email}` }).locator('visible=true');
    await actions.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await actions.click();
    await page.getByRole('menuitem', { name: 'Deactivate' }).click();
    return page.getByRole('dialog', { name: `Deactivate the account ${TRADER.email}?` });
  };
  let dialog = await open();
  await expect(dialog.getByText('Use this when someone leaves')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(backend.accountChanges).toHaveLength(0);

  await expect(await open()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(backend.accountChanges).toHaveLength(0);

  dialog = await open();
  await dialog.getByRole('button', { name: 'Deactivate' }).click();
  await expect.poll(() => backend.accountChanges[0]?.body).toEqual({ id: expect.any(String), active: false });
});

// Permission management (1.12.2026): Access shows who has what; on Edit the modules fold, a template ticks a typical
// set and the changes are listed before saving.

test('Access lists who has what and narrows to who has one role', async ({ page }) => {
  await backend.as(PARTNER);
  await page.goto('/users');
  await page.getByRole('tab', { name: 'Access' }).click();
  await expect(page).toHaveURL(/view=access/);
  const table = page.getByRole('table');
  await expect(table.getByRole('link', { name: new RegExp(ADMINISTRATION.name) })).toBeVisible();
  await page.getByLabel('Who has').selectOption({ label: 'Contract administration (accepts contracts)' });
  await expect(table.getByRole('link', { name: new RegExp(ADMINISTRATION.name) })).toBeVisible();
  await expect(table.getByRole('link', { name: new RegExp(TRADER.name) })).toHaveCount(0);
  // Administrators have everything, so they stay in the list.
  await expect(table.getByRole('link', { name: new RegExp(PARTNER.name) })).toBeVisible();
  await table.getByRole('link', { name: new RegExp(ADMINISTRATION.name) }).click();
  await expect(page.getByRole('heading', { name: ADMINISTRATION.name })).toBeVisible();
});

test('on Edit a template ticks a typical set and the changes are shown before saving', async ({ page }) => {
  await backend.as(PARTNER);
  await page.goto('/users');
  await page.getByRole('tab', { name: 'Access' }).click();
  await page.getByRole('table').getByRole('link', { name: new RegExp(TRADER.name) }).click();
  await expect(page.getByRole('heading', { name: 'Apps and access' })).toBeVisible();

  // Contracts is on, so its roles are in sight; folding it leaves a summary.
  await expect(page.getByRole('checkbox', { name: /Prepare packing lists/ })).toBeVisible();
  await page.getByRole('button', { name: 'Hide the roles in Contracts' }).click();
  await expect(page.getByRole('checkbox', { name: /Prepare packing lists/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Logistics' }).click();
  await expect(page.getByRole('button', { name: 'Logistics' })).toHaveAttribute('aria-pressed', 'true');
  const changes = page.getByRole('list', { name: 'Changes to save' });
  // Logistics looks at contracts read only (9.12.2026) instead of creating them.
  await expect(changes).toContainText('+ View contracts (read only)');
  await expect(changes).toContainText('+ Leave');
  await expect(changes).toContainText('− Contracts');
  // and prepares packing lists without Contracts (18.12.2026).
  await expect(changes).toContainText('+ Prepare packing lists');

  // The search finds a role of a folded module.
  await page.getByLabel('Search apps and permissions').fill('sign');
  await expect(page.getByRole('checkbox', { name: /^Contract signing/ })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /^News/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Save apps' }).click();
  await expect
    .poll(() => backend.accountChanges.find((c) => c.url === '/api/admin/users' && 'apps' in c.body)?.body.apps)
    .toEqual(['news', 'leave', 'contracts-packing', 'contracts-view', 'apex-chat']);
});

test('the Save apps bar keeps its padding at the bottom of the card', async ({ page }) => {
  // 14.12.2026: .safe-bottom (unlayered) overrode py-3, so the card ended right under the button.
  await backend.as(PARTNER);
  await page.goto('/users');
  await page.getByRole('tab', { name: 'Access' }).click();
  await page.getByRole('table').getByRole('link', { name: new RegExp(TRADER.name) }).click();
  const save = page.getByRole('button', { name: 'Save apps' });
  await save.scrollIntoViewIfNeeded();
  const bar = save.locator('xpath=ancestor::div[contains(@class,"sticky")][1]');
  const gap = await bar.evaluate((el, button) => {
    return el.getBoundingClientRect().bottom - (button as Element).getBoundingClientRect().bottom;
  }, await save.elementHandle());
  expect(gap).toBeGreaterThanOrEqual(12);
});
