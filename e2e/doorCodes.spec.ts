/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { ADMINISTRATION, BOARD, TRADER, TRADER_TWO, startBackend, type Backend } from './backend';

// Office door codes on the home page: hidden until the person confirms with a passkey (Face ID / fingerprint; here
// Chromium's virtual authenticator, verified by the real @simplewebauthn/server in e2e/doorCodesBackend.ts), shown
// for 30 seconds. Shared codes are for everyone, a personal code only for its person; administrators and "Manage door
// codes" enter them.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

/** A phone's built-in authenticator that always confirms the person (as Face ID would). */
async function faceId(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}

const widget = (page: Page) => page.getByRole('region', { name: 'Office door codes' });

/** The widget starts closed (owner's request of 3.12.2026): its title opens it. */
async function openWidget(page: Page) {
  await widget(page).getByRole('button', { name: 'Office door codes' }).click();
}

test('@phone a trader sets up Face ID once, then sees the shared codes and their own, own office first', async ({ page }) => {
  await faceId(page);
  await backend.as(TRADER);
  await page.goto('/');
  const codes = widget(page);
  // Closed at first: only the title.
  await expect(codes.getByRole('button', { name: 'Office door codes' })).toHaveAttribute('aria-expanded', 'false');
  await expect(codes.getByText('Downstairs door')).toHaveCount(0);
  await openWidget(page);
  await expect(codes.getByText('Downstairs door')).toBeVisible();
  // Hidden before confirming; the codes are not even in the page.
  await expect(codes.getByText('1357')).toHaveCount(0);
  await expect(codes.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(codes.getByRole('button', { name: 'Activity' })).toHaveCount(0);
  await expect(codes.locator('li > p').first()).toContainText('Lublin');
  await expect(codes.getByText('Your office')).toBeVisible();

  await codes.getByRole('button', { name: 'Set up Face ID / fingerprint' }).click();
  await expect(codes.getByText('1357')).toBeVisible();
  await expect(codes.getByText('2468')).toBeVisible();
  await expect(codes.getByText('9090')).toBeVisible();
  // Another trader's personal code never reaches this person.
  await expect(codes.getByText('5555')).toHaveCount(0);
  await expect(codes.getByText('Yours')).toHaveCount(2);
  await expect(codes.getByText(/Hides in \d+ s/)).toBeVisible();
  expect(backend.doorCodes.passkeys).toHaveLength(1);

  await codes.getByRole('button', { name: 'Hide' }).click();
  await expect(codes.getByText('1357')).toHaveCount(0);
  // Next time: the saved passkey only.
  await codes.getByRole('button', { name: 'Show codes' }).click();
  await expect(codes.getByText('9090')).toBeVisible();
  expect(backend.doorCodes.passkeys).toHaveLength(1);
  expect(backend.doorCodes.events.filter((e) => e.action === 'viewed')).toHaveLength(2);
});

test('the codes hide by themselves after 30 seconds', async ({ page }) => {
  await page.clock.install();
  await faceId(page);
  await backend.as(TRADER);
  await page.goto('/');
  await openWidget(page);
  await widget(page).getByRole('button', { name: 'Set up Face ID / fingerprint' }).click();
  await expect(widget(page).getByText('1357')).toBeVisible();
  await page.clock.runFor(31_000);
  await expect(widget(page).getByText('1357')).toHaveCount(0);
});

test('with "Manage door codes" Administration sets a trader\'s personal code in User management; only that trader is notified', async ({ page }) => {
  await backend.as({ ...ADMINISTRATION, apps: [...ADMINISTRATION.apps, 'edit-users', 'door-codes-admin'] });
  const tia = backend.people.find((p) => p.name === 'Tia Trade')!;
  await page.goto(`/users/${tia.id}`);
  const card = page.getByRole('region', { name: 'Door codes', exact: true });
  await expect(card.getByText(/Saved: .*Lublin 1/)).toBeVisible();
  await card.getByRole('radio', { name: 'Lublin' }).click();
  await expect(card.getByLabel('Door', { exact: true }).first()).toHaveValue('Entrance');
  // The old code is not shown; an empty code keeps it.
  await expect(card.getByLabel('Code', { exact: true }).first()).toHaveValue('');
  await card.getByRole('radio', { name: 'Rzeszów' }).click();
  await expect(card.getByText('Tia Trade has no code for Rzeszów yet.')).toBeVisible();
  await card.getByRole('button', { name: 'Add door' }).click();
  await card.getByLabel('Door', { exact: true }).first().fill('Upstairs door');
  await card.getByLabel('Code', { exact: true }).first().fill('4321');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Tia Trade: door codes of Rzeszów saved')).toBeVisible();
  await expect(card.getByText(/Saved: .*Rzeszów 1/)).toBeVisible();
  const rzeszow = backend.doorCodes.offices.find((o) => o.name === 'Rzeszów')!;
  expect(rzeszow.codes.map((c) => [c.label, c.code, c.userId === null])).toEqual([['Downstairs door', '1357', true], ['Upstairs door', '2468', false], ['Upstairs door', '4321', false]]);
  // Tia's Lublin code is untouched, and only she hears about the new one.
  expect(backend.doorCodes.offices.find((o) => o.name === 'Lublin')!.codes.map((c) => c.code)).toEqual(['9090', '5555']);
  expect(backend.doorCodes.notices).toEqual([{ title: 'Your door code for Rzeszów is ready', to: ['Tia Trade'] }]);
});

test('without "Manage door codes" User management has no door codes', async ({ page }) => {
  await backend.as({ ...ADMINISTRATION, apps: ['edit-users'] });
  const tia = backend.people.find((p) => p.name === 'Tia Trade')!;
  await page.goto(`/users/${tia.id}`);
  await expect(page.getByRole('heading', { name: 'Contact details' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Door codes', exact: true })).toHaveCount(0);
});

test('a changed shared code keeps the other doors and notifies everyone', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  await openWidget(page);
  await widget(page).getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit shared door codes' });
  await dialog.getByRole('radio', { name: 'Rzeszów' }).click();
  await expect(dialog.getByLabel('Door', { exact: true })).toHaveCount(1);
  await dialog.getByLabel('Code', { exact: true }).first().fill('8642');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Door codes of Rzeszów saved')).toBeVisible();
  const rzeszow = backend.doorCodes.offices.find((o) => o.name === 'Rzeszów')!;
  expect(rzeszow.codes.map((c) => [c.label, c.code])).toEqual([['Upstairs door', '2468'], ['Downstairs door', '8642']]);
  expect(backend.doorCodes.notices.map((n) => n.title)).toEqual(['Door codes of Rzeszów changed']);
  expect(backend.doorCodes.notices[0].to.length).toBeGreaterThan(1);
});

test('a wrong code is refused with a message', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  await openWidget(page);
  await widget(page).getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit shared door codes' });
  await dialog.getByRole('button', { name: 'Add door' }).click();
  await dialog.getByLabel('Door', { exact: true }).first().fill('Entrance');
  await dialog.getByLabel('Code', { exact: true }).first().fill('12x');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/should have 2–16 digits/)).toBeVisible();
  expect(backend.doorCodes.notices).toEqual([]);
});

test('an administrator sees who looked at the codes', async ({ page }) => {
  backend.doorCodes.events.push({ at: '2026-12-03T11:00:00Z', person: 'Tom Trader', action: 'viewed', office: null });
  await backend.as(BOARD);
  await page.goto('/');
  await openWidget(page);
  await widget(page).getByRole('button', { name: 'Activity' }).click();
  const dialog = page.getByRole('dialog', { name: 'Door codes: activity' });
  await expect(dialog.getByText('Tom Trader')).toBeVisible();
  await expect(dialog.getByText('viewed the codes')).toBeVisible();
});

test('without codes of their own or shared the widget is hidden from everyone who cannot add them', async ({ page }) => {
  for (const office of backend.doorCodes.offices) office.codes = office.codes.filter((c) => c.id === 'c2' || c.id === 'c3'); // Tom's own only
  await backend.as(TRADER_TWO);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  await expect(widget(page)).toHaveCount(0);
});
