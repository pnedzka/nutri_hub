/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { ADMINISTRATION, BOARD, PARTNER, TRADER, TRADER_TWO, startBackend, userId, type Backend, type TestPerson } from './backend';

// Start date and buddy (owner's request of 25.12.2026) in Add user and under Edit: what is optional, refused, kept,
// cleared and shown in the history.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const EDITOR: TestPerson = { ...ADMINISTRATION, apps: ['edit-users'] };
const next = (page: Page) => page.getByRole('button', { name: /^Next/ }).click();
const sent = () => backend.accountChanges.filter((c) => c.url === '/api/admin/users').map((c) => c.body);
const save = (page: Page) => page.getByRole('button', { name: 'Save start date and buddy' });
const date = (page: Page) => page.getByLabel('Start date');
const buddy = (page: Page) => page.getByLabel('Buddy');
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });

async function toTeamStep(page: Page) {
  await page.goto('/users/new');
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('new.one@example.org');
  await page.getByLabel('Repeat e-mail').fill('new.one@example.org');
  await page.getByLabel('Full name').fill('New One');
  await next(page);
  await expect(heading(page, 'Team and role')).toBeVisible();
}

/** From Team and role to the summary, then the only save. */
async function create(page: Page) {
  for (let i = 0; i < 10 && !(await heading(page, 'Check and create').isVisible()); i++) await next(page);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await page.getByRole('button', { name: /^Yes, / }).click();
}

async function edit(page: Page, person: TestPerson) {
  await page.goto(`/users/${userId(person)}`);
  await expect(heading(page, 'Start date and buddy')).toBeVisible();
}

test.describe('Add user', () => {
  test('both fields may stay empty: the summary leaves them out and nothing is set', async ({ page }) => {
    await backend.as(BOARD);
    await toTeamStep(page);
    await next(page);
    for (let i = 0; i < 10 && !(await heading(page, 'Check and create').isVisible()); i++) await next(page);
    await expect(page.getByText(/Starts:|Buddy:/)).toHaveCount(0);
    await create(page);
    await expect(page.getByText(/Invitation sent to/)).toBeVisible();
    expect(sent().at(-1)).toMatchObject({ startDate: null, buddyId: null });
  });

  test('only one of the two is shown and sent; a cleared date is not', async ({ page }) => {
    await backend.as(BOARD);
    await toTeamStep(page);
    await date(page).fill('2027-01-04');
    await date(page).fill('');
    await buddy(page).selectOption({ label: TRADER.name });
    for (let i = 0; i < 10 && !(await heading(page, 'Check and create').isVisible()); i++) await next(page);
    await expect(page.getByText(`Buddy: ${TRADER.name}`)).toBeVisible();
    await expect(page.getByText(/Starts:/)).toHaveCount(0);
    await create(page);
    await expect(page.getByText(/Invitation sent to/)).toBeVisible();
    expect(sent().at(-1)).toMatchObject({ startDate: null, buddyId: userId(TRADER) });
  });

  test('a date typed only in part, or with a wrong year, stops the step instead of getting lost', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Typed on a keyboard.');
    await backend.as(BOARD);
    await toTeamStep(page);
    await date(page).focus();
    await page.keyboard.type('0401');
    await next(page);
    await expect(page.getByText('Start date: choose a day from the calendar.')).toBeVisible();
    await expect(heading(page, 'Team and role')).toBeVisible();
    await date(page).fill('0027-01-04');
    await next(page);
    await expect(page.getByText('Start date: choose a day from the calendar.')).toBeVisible();
    await date(page).fill('2027-01-04');
    await next(page);
    await expect(heading(page, 'E-mail signature')).toBeVisible();
    // The same when a visited step is opened from the indicator.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await date(page).focus();
    await page.keyboard.press('Backspace');
    await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: /3\. / }).click();
    await expect(page.getByText('Start date: choose a day from the calendar.')).toBeVisible();
    await expect(heading(page, 'Team and role')).toBeVisible();
  });

  test('someone deactivated is not offered; a buddy deactivated meanwhile returns the wizard to its step', async ({ page }) => {
    backend.deactivated.add(userId(TRADER_TWO));
    await backend.as(BOARD);
    await toTeamStep(page);
    await expect(buddy(page).getByRole('option', { name: TRADER.name })).toHaveCount(1);
    await expect(buddy(page).getByRole('option', { name: TRADER_TWO.name })).toHaveCount(0);
    await date(page).fill('2027-01-04');
    await buddy(page).selectOption({ label: TRADER.name });
    backend.deactivated.add(userId(TRADER));
    await create(page);
    await expect(heading(page, 'Team and role')).toBeVisible();
    await expect(page.getByText('The buddy must have an active account.').first()).toBeVisible();
    // The answers stay; another buddy is enough.
    await expect(date(page)).toHaveValue('2027-01-04');
    await buddy(page).selectOption({ label: PARTNER.name });
    await create(page);
    await expect(page.getByText(/Invitation sent to/)).toBeVisible();
    expect(sent().at(-1)).toMatchObject({ startDate: '2027-01-04', buddyId: userId(PARTNER) });
  });

  test('with "Create user accounts" both fields are there and sent', async ({ page }) => {
    await backend.as({ email: 'cara.creator@example.com', name: 'Cara Creator', role: 'user', apps: ['create-users', 'news'] });
    await toTeamStep(page);
    await date(page).fill('2027-02-01');
    await buddy(page).selectOption({ label: TRADER.name });
    await create(page);
    await expect(page.getByText(/Invitation sent to/)).toBeVisible();
    expect(sent().at(-1)).toMatchObject({ startDate: '2027-02-01', buddyId: userId(TRADER) });
  });
});

test.describe('Edit', () => {
  test('saved values are there after a reload and in the history; both can be cleared', async ({ page }) => {
    await backend.as(EDITOR);
    await edit(page, TRADER);
    await expect(save(page)).toBeDisabled();
    // Nobody is their own buddy.
    await expect(buddy(page).getByRole('option', { name: PARTNER.name })).toHaveCount(1);
    await expect(buddy(page).getByRole('option', { name: TRADER.name })).toHaveCount(0);
    await date(page).fill('2027-01-04');
    await buddy(page).selectOption({ label: PARTNER.name });
    await save(page).click();
    await expect(page.getByText('Start date and buddy saved')).toBeVisible();
    expect(sent()).toEqual([{ id: userId(TRADER), startDate: '2027-01-04', buddyId: userId(PARTNER) }]);
    await expect(save(page)).toBeDisabled();
    await expect(page.getByText('Start date changed: 4 Jan 2027')).toBeVisible();
    await expect(page.getByText(`Buddy changed: ${PARTNER.name}`)).toBeVisible();

    await page.reload();
    await expect(date(page)).toHaveValue('2027-01-04');
    await expect(buddy(page)).toHaveValue(userId(PARTNER));

    await date(page).fill('');
    await buddy(page).selectOption('');
    await save(page).click();
    await expect.poll(() => sent().at(-1)).toEqual({ id: userId(TRADER), startDate: null, buddyId: null });
    await expect(page.getByText('Start date changed: none')).toBeVisible();
    await expect(page.getByText('Buddy changed: none')).toBeVisible();
  });

  test('Cancel brings back the saved values and sends nothing', async ({ page }) => {
    backend.starts.set(userId(TRADER), { startDate: '2027-01-04', buddyId: userId(PARTNER) });
    await backend.as(BOARD);
    await edit(page, TRADER);
    await date(page).fill('2027-03-01');
    await buddy(page).selectOption({ label: BOARD.name });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(date(page)).toHaveValue('2027-01-04');
    await expect(buddy(page)).toHaveValue(userId(PARTNER));
    await expect(save(page)).toBeDisabled();
    expect(sent()).toEqual([]);
  });

  test('a buddy who has left stays visible and does not stop a change of the date', async ({ page }) => {
    backend.starts.set(userId(TRADER), { startDate: '2027-01-04', buddyId: userId(PARTNER) });
    backend.deactivated.add(userId(PARTNER));
    await backend.as(BOARD);
    await edit(page, TRADER);
    await expect(buddy(page).locator('option:checked')).toHaveText(PARTNER.name);
    await date(page).fill('2027-01-11');
    await save(page).click();
    await expect(page.getByText('Start date and buddy saved')).toBeVisible();
    expect(sent()).toEqual([{ id: userId(TRADER), startDate: '2027-01-11' }]);
  });

  test('a refusal is shown and keeps what was entered', async ({ page }) => {
    await backend.as(BOARD);
    await edit(page, TRADER);
    await buddy(page).selectOption({ label: PARTNER.name });
    backend.deactivated.add(userId(PARTNER));
    await save(page).click();
    await expect(page.getByText('Could not save the start date and buddy')).toBeVisible();
    await expect(page.getByText('The buddy must have an active account.')).toBeVisible();
    await expect(buddy(page)).toHaveValue(userId(PARTNER));
    await expect(save(page)).toBeEnabled();
  });

  test('a date left unfinished is not saved as "no date"', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Typed on a keyboard.');
    backend.starts.set(userId(TRADER), { startDate: '2027-01-04', buddyId: null });
    await backend.as(BOARD);
    await edit(page, TRADER);
    await date(page).focus();
    await page.keyboard.press('Backspace');
    await save(page).click();
    await expect(page.getByText('Start date: choose a day from the calendar.')).toBeVisible();
    expect(sent()).toEqual([]);
    await date(page).fill('2027-01-05');
    await save(page).click();
    await expect.poll(() => sent()).toEqual([{ id: userId(TRADER), startDate: '2027-01-05' }]);
  });
});

test('@phone the fields fit a phone in Add user and under Edit', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  const fits = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    for (const field of [date(page), buddy(page)]) expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  };
  await toTeamStep(page);
  await date(page).fill('2027-01-04');
  await buddy(page).selectOption({ label: TRADER.name });
  await fits();
  await edit(page, TRADER);
  await fits();
  await date(page).fill('2027-01-04');
  await save(page).click();
  await expect(page.getByText('Start date and buddy saved')).toBeVisible();
});
