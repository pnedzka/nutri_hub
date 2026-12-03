/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { ADMINISTRATION, BOARD, TRADER, startBackend, type Backend } from './backend';

// Office door codes on the home page: hidden until the person confirms with a passkey (Face ID / fingerprint; here
// Chromium's virtual authenticator, verified by the real @simplewebauthn/server in e2e/doorCodesBackend.ts), shown
// for 30 seconds; administrators and "Manage door codes" change them.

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

test('@phone a trader sets up Face ID once, then sees the codes of both offices, own office first', async ({ page }) => {
  await faceId(page);
  await backend.as(TRADER);
  await page.goto('/');
  const codes = widget(page);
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
  await widget(page).getByRole('button', { name: 'Set up Face ID / fingerprint' }).click();
  await expect(widget(page).getByText('1357')).toBeVisible();
  await page.clock.runFor(31_000);
  await expect(widget(page).getByText('1357')).toHaveCount(0);
});

test('with "Manage door codes" Administration changes a code and keeps the other one', async ({ page }) => {
  await backend.as({ ...ADMINISTRATION, apps: [...ADMINISTRATION.apps, 'door-codes-admin'] });
  await page.goto('/');
  const codes = widget(page);
  await expect(codes.getByRole('button', { name: 'Activity' })).toHaveCount(0);
  await codes.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit door codes' });
  await dialog.getByRole('radio', { name: 'Rzeszów' }).click();
  await expect(dialog.getByLabel('Door').first()).toHaveValue('Downstairs door');
  // The old codes are not shown; an empty code keeps it.
  await expect(dialog.getByLabel('Code').first()).toHaveValue('');
  await dialog.getByLabel('Code').first().fill('4321');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Door codes of Rzeszów saved')).toBeVisible();
  const rzeszow = backend.doorCodes.offices.find((o) => o.name === 'Rzeszów')!;
  expect(rzeszow.codes.map((c) => [c.label, c.code])).toEqual([['Downstairs door', '4321'], ['Upstairs door', '2468']]);
  expect(backend.doorCodes.notices).toEqual(['Door codes of Rzeszów changed']);
});

test('a wrong code is refused with a message', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  await widget(page).getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit door codes' });
  await dialog.getByLabel('Code').first().fill('12x');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/should have 2–16 digits/)).toBeVisible();
  expect(backend.doorCodes.notices).toEqual([]);
});

test('an administrator sees who looked at the codes', async ({ page }) => {
  backend.doorCodes.events.push({ at: '2026-12-03T11:00:00Z', person: 'Tom Trader', action: 'viewed', office: null });
  await backend.as(BOARD);
  await page.goto('/');
  await widget(page).getByRole('button', { name: 'Activity' }).click();
  const dialog = page.getByRole('dialog', { name: 'Door codes: activity' });
  await expect(dialog.getByText('Tom Trader')).toBeVisible();
  await expect(dialog.getByText('viewed the codes')).toBeVisible();
});

test('without codes the widget is hidden from everyone who cannot add them', async ({ page }) => {
  for (const office of backend.doorCodes.offices) office.codes = [];
  await backend.as(TRADER);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  await expect(widget(page)).toHaveCount(0);
});
