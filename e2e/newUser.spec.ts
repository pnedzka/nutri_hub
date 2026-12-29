/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend, type TestPerson } from './backend';

// User management → Add user as a wizard (owner's decision of 13.12.2026): a step indicator on top, a gap can wait
// until the end, visited steps open again without losing anything, a summary with Edit before the only save.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const RZESZOW = '00000000-0000-4000-8000-0000000000a1';
const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' });
const next = (page: Page) => page.getByRole('button', { name: /^Next/ }).click();
const posted = () => backend.accountChanges.find((c) => c.url === '/api/admin/users' && 'email' in c.body)?.body;

async function person(page: Page, email: string, name = 'Anna Nowak') {
  await page.goto('/users/new');
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill(email);
  await page.getByLabel('Repeat e-mail').fill(email);
  await page.getByLabel('Full name').fill(name);
  await next(page);
}

test('an administrator goes through every step and creates the account with its mailbox', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Desktop indicator.');
  backend.mailboxDomains.push('example.com');
  await backend.as(BOARD);
  await page.goto('/users/new');

  // "Next" checks the step: no address, no name.
  await next(page);
  await expect(page.getByText('Enter the e-mail address the person will sign in with.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Person' })).toBeVisible();
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('anna.nowak@example.com');
  await page.getByLabel('Repeat e-mail').fill('anna.nowak@exmaple.com');
  await page.getByLabel('Full name').fill('Anna Nowak');
  await next(page);
  // The address is typed twice: a typo in either stops the wizard.
  await expect(page.getByText('The two addresses differ. Type the address again.')).toBeVisible();
  await page.getByLabel('Repeat e-mail').fill('anna.nowak@example.com');
  await next(page);

  // Team and role: the department ticks its template in Access.
  await expect(page.getByRole('heading', { name: 'Team and role' })).toBeVisible();
  await expect(steps(page).getByRole('button', { name: /1\. Person, done/ })).toBeVisible();
  await page.getByLabel('Department').fill('Trade');
  await page.getByLabel('Job title').fill('International Commodity Trader');
  await page.getByLabel('Office').selectOption({ label: 'Rzeszów' });
  await page.getByLabel('Mobile', { exact: true }).fill('600 abc');
  await next(page);
  await expect(page.getByText(/Mobile: enter digits only/)).toBeVisible();
  await page.getByLabel('Mobile', { exact: true }).fill('600 100 200');
  await page.getByLabel('Manager').selectOption({ label: TRADER.name });
  await page.getByLabel('Start date').fill('2027-01-04');
  await page.getByLabel('Buddy').selectOption({ label: TRADER.name });
  await next(page);

  // E-mail signature: a preview from the previous steps; layout and a corrected field (owner's decision of 21.12.2026).
  await expect(page.getByRole('heading', { name: 'E-mail signature' })).toBeVisible();
  const preview = page.getByTestId('signature-preview').contentFrame();
  await expect(preview.getByText('Anna Nowak')).toBeVisible();
  await expect(preview.getByText('International Commodity Trader')).toBeVisible();
  await page.getByRole('radio', { name: 'Minimal' }).click();
  await page.getByRole('button', { name: /Correct the details/ }).click();
  await page.getByLabel('Job title').fill('Commodity Trader');
  await expect(preview.getByText(/Commodity Trader/)).toBeVisible();
  await expect(preview.getByText('International Commodity Trader')).toHaveCount(0);
  await next(page);

  await expect(page.getByRole('heading', { name: 'Apps and access' })).toBeVisible();
  await expect(page.getByText(/Ticked from the department: the Trade template/)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /^Needs a HubSpot account/ })).toBeChecked();
  await next(page);

  // Company mailbox: 5 GB by default, the mobile offered for the text message, the knowledge base ticked.
  await expect(page.getByLabel('Create the mailbox on dhosting')).toBeChecked();
  await expect(page.getByLabel('Mailbox size')).toHaveValue('5');
  await expect(page.getByLabel('Connect to the knowledge base')).toBeChecked();
  // The password by text message is a choice; without it the wizard says it is handed over in person (26.12.2026).
  const sms = page.getByRole('checkbox', { name: /^Send the mailbox password by text message/ });
  await expect(sms).not.toBeChecked();
  await expect(page.getByText(/you will have to give the person the mailbox password yourself/)).toBeVisible();
  await expect(page.getByLabel('Mobile for the password')).toHaveCount(0);
  await sms.check();
  await expect(page.getByText(/Set up the phone first/)).toBeVisible();
  // The missing number does not stop "Next": the step is marked and says what is missing when opened again.
  await next(page);
  await expect(page.getByRole('heading', { name: 'Door codes' })).toBeVisible();
  await steps(page).getByRole('button', { name: /5\. Mailbox, needs a fix/ }).click();
  await expect(page.getByText('Enter a mobile number, e.g. +48 600 100 200.')).toBeVisible();
  await page.getByRole('button', { name: /Use their mobile/ }).click();
  await page.getByLabel('Mailbox description').fill('Anna Nowak, Trade');
  await next(page);

  // Door codes: the usual doors of each office are suggested; a code is optional.
  await expect(page.getByRole('heading', { name: 'Door codes' })).toBeVisible();
  await page.locator(`#new-code-${RZESZOW}-0`).fill('2580');
  await next(page);

  await expect(page.getByRole('heading', { name: 'Sign-in' })).toBeVisible();
  await expect(page.getByText(/which works (for 72 hours|until \d+ \w+ \d{4})/)).toBeVisible();
  await next(page);

  // Summary: Edit goes back and the answers stay.
  await expect(page.getByRole('heading', { name: 'Check and create' })).toBeVisible();
  await expect(page.getByText('Trade · International Commodity Trader')).toBeVisible();
  await expect(page.getByText(`Starts: 4 Jan 2027 · Buddy: ${TRADER.name}`)).toBeVisible();
  await page.getByRole('button', { name: 'Edit Team and role' }).click();
  await expect(page.getByLabel('Job title')).toHaveValue('International Commodity Trader');
  await expect(page.getByLabel('Start date')).toHaveValue('2027-01-04');
  await steps(page).getByRole('button', { name: /8\. Summary/ }).click();

  // The final confirmation says what will happen; going back to the summary creates nothing.
  await page.getByRole('button', { name: 'Send invitation' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Create the account for Anna Nowak?')).toBeVisible();
  await expect(dialog.getByText(/mailbox anna.nowak@example.com is created on dhosting \(5 GB\) and connected to the knowledge base/)).toBeVisible();
  await expect(dialog.getByText(/make sure that phone is set up and receives messages/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Back to the summary' }).click();
  expect(posted()).toBeUndefined();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await page.getByRole('button', { name: 'Yes, send the invitation' }).click();

  await expect(page.getByText('Company mailbox created')).toBeVisible();
  await expect(page.getByTestId('mailbox-password')).toHaveText('Mbx-Test-Pass-42');
  await expect(page.getByText('The mailbox is connected to the knowledge base.')).toBeVisible();
  expect(posted()).toMatchObject({
    email: 'anna.nowak@example.com',
    fullName: 'Anna Nowak',
    role: 'user',
    apps: ['neutralizer', 'owner-lookup', 'news', 'leave', 'contracts', 'complaints', 'apex-chat'],
    profile: { department: 'Trade', jobTitle: 'International Commodity Trader', mobile: '600 100 200', officeId: RZESZOW },
    mailbox: { phone: '600 100 200', description: 'Anna Nowak, Trade', size: '5', knowledgeBase: true },
    signature: { template: 'minimal', position: 'Commodity Trader' },
    hubspot: true,
    startDate: '2027-01-04',
    buddyId: backend.people.find((p) => p.email === TRADER.email)?.id,
  });
  await expect.poll(() => backend.doorCodes.offices[0].codes.filter((c) => c.userId === '00000000-0000-4000-8000-00000000e001').map((c) => c.code)).toEqual(['2580']);
});

// Owner's decision of 24.12.2026: the Microsoft 365 account is made in the same wizard.
test('the wizard creates a Microsoft 365 account with a free licence', async ({ page }) => {
  backend.microsoftDomains.push('example.com');
  backend.microsoftLicenses.push(
    { id: 'sku-standard', name: 'Microsoft 365 Business Standard', total: 10, free: 2 },
    { id: 'sku-basic', name: 'Microsoft 365 Business Basic', total: 5, free: 0 },
  );
  await backend.as(BOARD);
  await person(page, 'anna.nowak@example.com');
  for (let i = 0; i < 3; i++) await next(page);
  await expect(page.getByRole('heading', { name: 'Microsoft 365' })).toBeVisible();
  await expect(page.getByLabel('Create the Microsoft 365 account')).toBeChecked();
  await expect(page.getByLabel('Licence')).toHaveValue('sku-standard');
  await expect(page.getByRole('option', { name: 'Microsoft 365 Business Basic (none free, to be bought)' })).toBeEnabled();
  for (let i = 0; i < 3; i++) await next(page);
  await expect(page.getByText('Create anna.nowak@company.onmicrosoft.com · Microsoft 365 Business Standard')).toBeVisible();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('dialog').getByText(/The invitation and the Microsoft 365 account cannot be taken back/)).toBeVisible();
  await page.getByRole('button', { name: /^Yes, / }).click();
  await expect(page.getByText('Microsoft 365 account created (Microsoft 365 Business Standard)')).toBeVisible();
  await expect(page.getByTestId('microsoft-login')).toHaveText('anna.nowak@company.onmicrosoft.com');
  await expect(page.getByTestId('microsoft-password')).toHaveText('Ms-Test-Pass-42');
  expect(posted()).toMatchObject({ microsoft: { license: 'sku-standard' } });
});

// Owner's request of 25.12.2026: Administration makes the account, an administrator buys the licence afterwards.
test('without a free licence the Microsoft 365 account is created and waits for one', async ({ page }) => {
  backend.microsoftDomains.push('example.com');
  backend.microsoftLicenses.push(
    { id: 'sku-basic', name: 'Microsoft 365 Business Basic', total: 1, free: 0 },
    { id: 'sku-standard', name: 'Microsoft 365 Business Standard', total: 15, free: 0 },
  );
  await backend.as(BOARD);
  await person(page, 'anna.nowak@example.com');
  for (let i = 0; i < 3; i++) await next(page);
  await expect(page.getByLabel('Licence')).toHaveValue('sku-standard');
  await expect(page.getByText(/the administrators are asked to buy one/)).toBeVisible();
  for (let i = 0; i < 3; i++) await next(page);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('dialog').getByText(/The administrators are asked to buy the licence/)).toBeVisible();
  await page.getByRole('button', { name: /^Yes, / }).click();
  await expect(page.getByText('Microsoft 365 account created, waiting for a licence')).toBeVisible();
  await expect(page.getByText(/asked to buy Microsoft 365 Business Standard/)).toBeVisible();
  expect(posted()).toMatchObject({ microsoft: { license: 'sku-standard' } });
});

// Owner's decision of 26.12.2026: people make the HubSpot account by hand, the wizard only asks for it.
test('the wizard asks for a HubSpot account, unless it is unticked or already there', async ({ page }) => {
  const add = async (email: string, hubspot: boolean) => {
    await person(page, email);
    for (let i = 0; i < 2; i++) await next(page);
    const box = page.getByRole('checkbox', { name: /^Needs a HubSpot account/ });
    await expect(box).toBeChecked();
    if (!hubspot) await box.uncheck();
    for (let i = 0; i < 3; i++) await next(page);
    await expect(page.getByText(hubspot ? 'HubSpot account: requested after saving' : 'No HubSpot account')).toBeVisible();
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByRole('dialog').getByText(/people who create HubSpot accounts are asked/)).toHaveCount(hubspot ? 1 : 0);
    await page.getByRole('button', { name: /^Yes, / }).click();
    await expect(page.getByText(/Invitation sent to/)).toBeVisible();
  };
  await backend.as(BOARD);
  await add('anna.nowak@example.com', true);
  await expect(page.getByText('The people who create HubSpot accounts were asked to make one.')).toBeVisible();
  backend.hubspotOwners.push('ben.known@example.com');
  await add('ben.known@example.com', true);
  await expect(page.getByText('The person already has a HubSpot account.')).toBeVisible();
  await add('no.hubspot@example.com', false);
  await expect(page.getByText(/HubSpot account/)).toHaveCount(0);
  expect(backend.accountChanges.filter((c) => 'email' in c.body).map((c) => c.body.hubspot)).toEqual([true, true, false]);
});

test('the mailbox step is passed over for an address outside the company domains', async ({ page }) => {
  backend.mailboxDomains.push('example.com');
  await backend.as(BOARD);
  await person(page, 'anna@gmail.com');
  await next(page);
  await next(page);
  await next(page);
  await expect(page.getByRole('heading', { name: 'Door codes' })).toBeVisible();
  await next(page);
  await next(page);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await page.getByRole('button', { name: /^Yes, / }).click();
  await expect(page.getByText(/Invitation sent to/)).toBeVisible();
  expect(posted()?.mailbox).toBeUndefined();
});

// 23.12.2026: the address changed before the screen did, so a quick second "Next" opened the same step again.
test('quick clicks on "Next" each open the next step, and Back returns through them', async ({ page }) => {
  await backend.as(BOARD);
  await person(page, 'anna@gmail.com');
  await expect(page.getByRole('heading', { name: 'Team and role' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Person' })).toBeVisible();
  await next(page);
  await expect(page.getByRole('heading', { name: 'Team and role' })).toBeVisible();
  // Clicks sent from the page, with no pause for the router to catch up.
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) {
      document.querySelector<HTMLButtonElement>('form button[type="submit"]')!.click();
      await Promise.resolve();
    }
  });
  await expect(page.getByRole('heading', { name: 'Door codes' })).toBeVisible();
  await expect(page).toHaveURL(/step=doors/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Apps and access' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'E-mail signature' })).toBeVisible();
});

// Owner's request of 27.12.2026: a gap can wait until the end; only the person has to be right to go on.
test('@phone a gap can wait: the summary names it and "Create account" opens the step', async ({ page }) => {
  await backend.as(BOARD);
  await person(page, 'anna@gmail.com');
  for (const title of ['Team and role', 'E-mail signature', 'Apps and access', 'Door codes']) {
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await next(page);
  }
  await page.getByRole('radio', { name: /start password/i }).check();
  await page.getByRole('textbox', { name: 'Start password' }).fill('short');
  await next(page);
  // Something typed wrong stops at once; an empty field does not.
  await expect(page.getByRole('heading', { name: 'Sign-in' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Start password' }).fill('');
  await next(page);

  await expect(page.getByRole('heading', { name: 'Check and create' })).toBeVisible();
  const missing = page.getByText('The password must be at least 10 characters long.');
  await expect(missing).toBeVisible();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Sign-in' })).toBeVisible();
  await expect(missing).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Start password' })).toBeFocused();
  await page.getByRole('textbox', { name: 'Start password' }).fill('Long-Enough-1');
  await next(page);
  await expect(page.getByRole('heading', { name: 'Check and create' })).toBeVisible();
  await expect(missing).toHaveCount(0);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('dialog').getByText('Create the account for Anna Nowak?')).toBeVisible();
});

test('a refusal from the server takes the wizard back to the step it is about', async ({ page }) => {
  await backend.as(BOARD);
  await person(page, TRADER.email, TRADER.name);
  for (let i = 0; i < 5; i++) await next(page);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await page.getByRole('button', { name: /^Yes, / }).click();
  await expect(page.getByRole('heading', { name: 'Person' })).toBeVisible();
  await expect(page.getByText('A user with this address already exists.').first()).toBeVisible();
});

test('with "Create user accounts" the whole wizard is there, without the administrator role', async ({ page }) => {
  const CREATOR: TestPerson = { email: 'cara.creator@example.com', name: 'Cara Creator', role: 'user', apps: ['create-users', 'news', 'leave'] };
  backend.mailboxDomains.push('example.com');
  await backend.as(CREATOR);
  await person(page, 'new.one@example.com', 'New One');
  await expect(page.getByLabel('Manager')).toBeVisible();
  await expect(page.getByText('Administrator', { exact: true })).toHaveCount(0);
  await next(page);
  await next(page);
  await next(page);
  await expect(page.getByLabel('Create the mailbox on dhosting')).toBeVisible();
  await next(page);
  // Comes with the permission (28.12.2026), as do the days of leave of the new person.
  await expect(page.getByRole('heading', { name: 'Door codes', exact: true })).toBeVisible();
  await next(page);
  await page.getByText('Set a start password').click();
  await next(page);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: /^Yes, / }).click();
  await expect(page.getByText('Account created. Pass on the sign-in details:')).toBeVisible();
  expect(posted()).toMatchObject({ role: 'user', invite: false, apps: ['news', 'leave'], leave: { annualDays: 26 } });
});

test('@phone the wizard fits a phone and its list of steps opens', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 640, 'Phone layout only; tablets show every step.');
  await backend.as(BOARD);
  await person(page, 'phone.person@example.com', 'Phone Person');
  await expect(steps(page).getByText('Step 2 of')).toBeVisible();
  await steps(page).getByRole('button', { name: /Team and role/ }).click();
  await steps(page).getByRole('button', { name: /Person/ }).last().click();
  await expect(page.getByRole('textbox', { name: 'E-mail', exact: true })).toHaveValue('phone.person@example.com');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

// Owner's request of 26.12.2026: without the text message the mailbox password is handed over in person.
test('@phone without a text message the wizard says to pass the mailbox password on yourself', async ({ page }) => {
  backend.mailboxDomains.push('example.com');
  await backend.as(BOARD);
  await person(page, 'anna.nowak@example.com');
  for (let i = 0; i < 3; i++) await next(page);
  await expect(page.getByRole('heading', { name: 'Company mailbox' })).toBeVisible();
  // A number typed and then given up is not sent.
  const sms = page.getByRole('checkbox', { name: /^Send the mailbox password by text message/ });
  await sms.check();
  await page.getByLabel('Mobile for the password').fill('600 100 200');
  await sms.uncheck();
  for (let i = 0; i < 3; i++) await next(page);
  await expect(page.getByText(/Password shown after saving, you pass it on yourself/)).toBeVisible();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('dialog').getByText(/you give it to the person yourself/)).toBeVisible();
  await page.getByRole('button', { name: /^Yes, / }).click();
  await expect(page.getByText(/no text message was sent/)).toBeVisible();
  expect((posted()?.mailbox as { phone?: string }).phone).toBeUndefined();
});

// Paweł 29.12.2026: Logistics works without HubSpot, yet the people who make those accounts were asked for one.
test('the HubSpot account follows the department until it is ticked by hand', async ({ page }) => {
  await backend.as(BOARD);
  await person(page, 'anna.nowak@example.com');
  const box = page.getByRole('checkbox', { name: /^Needs a HubSpot account/ });
  const department = async (name: string) => {
    await page.getByLabel('Department').fill(name);
    for (let i = 0; i < 2; i++) await next(page);
    await expect(box).toBeVisible();
  };
  const back = async () => {
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Back', exact: true }).click();
  };
  await department('Logistics');
  await expect(box).not.toBeChecked();
  await back();
  await department('Trade');
  await expect(box).toBeChecked();
  await box.uncheck();
  await back();
  await department('Administration');
  await expect(box).not.toBeChecked();
});
