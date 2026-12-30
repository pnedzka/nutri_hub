/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import { formatDayPl } from '../shared/format.ts';
import { startBackend, TRADER, userId, type Backend, type TestPerson } from './backend';

// Onboarding (/onboarding, 27.12.2026): equipment, the list of tasks of a new person, Add user from it, the handover card.

const OFFICE: TestPerson = { email: 'olga.office@example.com', name: 'Olga Office', role: 'user', apps: ['create-users', 'news'] };

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await backend.as(OFFICE);
});

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

async function startList(page: Page, equipment = 'iPhone i MacBook') {
  await page.goto('/onboarding');
  await page.getByRole('button', { name: 'Rozpocznij wdrożenie' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Rozpocznij' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Wpisz imię i nazwisko.');
  await dialog.getByLabel('Imię i nazwisko').fill('Nina Newcomer');
  await dialog.getByLabel('Dział').fill('Trade');
  await dialog.getByLabel('Stanowisko', { exact: true }).selectOption('Inne (wpisz)');
  await dialog.getByLabel('Nowe stanowisko').fill('Junior Trader');
  await dialog.getByLabel('Data startu').fill('2099-01-12');
  await dialog.getByLabel('Sprzęt').selectOption(equipment);
  await dialog.getByRole('button', { name: 'Rozpocznij' }).click();
  await expect(heading(page, 'Nina Newcomer')).toBeVisible();
}

const step = (page: Page) => page.getByRole('navigation', { name: 'Kroki wdrożenia' });
/** Scrolling away closes an open menu, so the page comes to rest before the click. */
async function openMenu(page: Page, name: string) {
  const button = page.getByRole('button', { name });
  await button.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await button.click();
}
/** Opens a step from the indicator; on a phone its list opens first. */
async function openStep(page: Page, name: RegExp) {
  if (await step(page).getByText(/^Krok \d z \d$/).isVisible()) await step(page).getByRole('button').first().click();
  await step(page).getByRole('button', { name }).filter({ visible: true }).last().click();
}
const next = (page: Page) => page.getByRole('button', { name: /^(Dalej|Next)/ }).click();

test('@phone one wizard from the equipment through the account to the handover card', async ({ page }) => {
  await startList(page);
  await expect(page.getByText('Zrobione: 0 z 5')).toBeVisible();
  await expect(heading(page, 'Sprzęt dla tej osoby')).toBeVisible();
  await expect(page.getByText('W bazie nie ma wolnego telefonu.')).toBeVisible();
  // Five working days before Monday 12 January, over Epiphany and the weekend.
  await expect(page.getByRole('listitem', { name: 'Set aside a phone and a laptop' }).getByText('Termin: 2 sty 2099 · Olga Office')).toBeVisible();
  // The instructions of an open task are there without a click.
  await expect(page.getByText('Check the stickers.')).toBeVisible();

  await page.getByLabel('Odłóż sprzęt', { exact: true }).selectOption({ label: 'Laptop: TestBook Air · TB_001' });
  await page.getByRole('button', { name: 'Zarezerwuj' }).click();
  await expect(page.getByRole('button', { name: 'Zwolnij: TestBook Air · TB_001' })).toBeVisible();
  await expect(page.getByText('Zostało do zrobienia: 1.')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Set aside a phone and a laptop' }).click();
  await expect(page.getByText('Zrobione: 1 z 5')).toBeVisible();
  // Ticking the last task does not turn the page; the instructions fold.
  await expect(page.getByText('Check the stickers.')).toHaveCount(0);
  await fits(page);

  // The account is a step of the same wizard, with the details filled in.
  await next(page);
  await expect(page.getByLabel('Imię i nazwisko')).toHaveValue('Nina Newcomer');
  await expect(page.getByText('Najpierw go przygotuj')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('nina@example.org');
  await page.getByLabel('Powtórz e-mail').fill('nina@example.org');
  await next(page);
  await expect(page.getByLabel('Dział', { exact: true })).toHaveValue('Trade');
  await expect(page.getByLabel('Data startu')).toHaveValue('2099-01-12');
  await expect(page.getByLabel('Lista wdrożenia')).toHaveCount(0);
  await fits(page);
  // Back leads through the account's steps to the step before; what was typed stays.
  await page.getByRole('button', { name: 'Wstecz', exact: true }).click();
  await expect(page.getByLabel('Imię i nazwisko')).toBeVisible();
  await page.getByRole('button', { name: 'Wstecz', exact: true }).click();
  await expect(page.getByText('Wydany', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Set aside a phone and a laptop' })).toBeChecked();
  await next(page);
  await expect(page.getByRole('textbox', { name: 'E-mail', exact: true })).toHaveValue('nina@example.org');
  for (let i = 0; i < 10 && !(await heading(page, 'Sprawdź i utwórz').isVisible()); i++) await next(page);
  await page.getByRole('button', { name: 'Wyślij zaproszenie' }).click();
  await page.getByRole('button', { name: /^Tak, / }).click();
  await expect(page.getByText('Zaproszenie wysłane na nina@example.org')).toBeVisible();
  await expect(page.getByText('Zrobione: 2 z 5')).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Create the Intranet account' }).getByText(/^Zrobione, .*, Intranet$/)).toBeVisible();
  expect(backend.onboarding.lists).toHaveLength(1);

  await next(page);
  await page.getByRole('checkbox', { name: 'Set up the MacBook' }).click();
  await expect(page.getByText('Zrobione: 3 z 5')).toBeVisible();
  // What was shown only once after saving is still there on the way back.
  await page.getByRole('button', { name: 'Wstecz', exact: true }).click();
  await expect(page.getByText('Zaproszenie wysłane na nina@example.org')).toBeVisible();
  await next(page);
  await next(page);

  // Left and opened again: it continues where work waits.
  await page.goto('/onboarding');
  await page.getByRole('link', { name: 'Nina Newcomer' }).click();
  await expect(page.getByRole('heading', { name: 'Dostęp do narzędzi 0 z 1' })).toBeVisible();
  await openMenu(page, 'Działania: Synology account');
  await page.getByRole('menuitem', { name: 'Niepotrzebne dla tej osoby' }).click();
  await expect(page.getByText('Zrobione: 4 z 5')).toBeVisible();
  await next(page);

  // Chargers, mice and the like come from the register (Paweł 28.12.2026); only the rest is typed.
  await expect(page.getByRole('checkbox', { name: 'Mouse' })).toHaveCount(0);
  await page.getByLabel('Rzeczy spoza bazy sprzętu').fill('Cable, bag');
  await page.getByLabel('Uwagi').fill('A scratch on the lid');
  const [card] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Pobierz kartę (PDF)' }).click()]);
  expect(card.suggestedFilename()).toBe('Protokol przekazania sprzetu Nina Newcomer.pdf');
  expect(backend.onboarding.lists[0]).toMatchObject({ accessories: 'Cable, bag', remarks: 'A scratch on the lid' });
  await page.getByRole('button', { name: 'Oznacz jako wydany' }).click();
  await page.getByRole('button', { name: 'Sprzęt wydany', exact: true }).click();
  await expect(page.getByText('Zrobione: 5 z 5')).toBeVisible();
  await expect(page.getByText('Zakończone', { exact: true })).toBeVisible();
  await fits(page);
  await page.getByRole('button', { name: 'Zakończ', exact: true }).click();
  await page.getByText('Zakończone (1)').click();
  await expect(page.getByRole('link', { name: 'Nina Newcomer' })).toBeVisible();
  await fits(page);
});

test('@phone steps open in any order, the browser goes back a step, quick clicks do not repeat one', async ({ page }) => {
  await startList(page);
  await openStep(page, /Przekazanie/);
  await expect(heading(page, 'Karta przekazania')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zamknij, dokończę później' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('checkbox', { name: 'Set aside a phone and a laptop' })).toBeVisible();
  await openStep(page, /Laptop/);
  await page.getByRole('button', { name: /^Dalej/ }).dblclick();
  await expect(heading(page, 'Karta przekazania')).toBeVisible();
});

// Review of 28.12.2026, before the first real onboarding: the account is made a few days before the first day.
test('a quick "Next" in the account step does not lead back to the equipment', async ({ page }) => {
  await backend.as(OFFICE);
  await startList(page);
  await next(page);
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('nina@example.com');
  await page.getByLabel('Powtórz e-mail').fill('nina@example.com');
  await openStep(page, /Sprzęt/);
  // Two clicks before the router shows the address of the first one.
  await page.evaluate(async () => {
    const click = (text: RegExp) => [...document.querySelectorAll('button')].filter((b) => b.offsetParent && text.test(b.innerText)).at(-1)!.click();
    click(/^Dalej/);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    click(/^Dalej: Zespół/);
  });
  await expect(heading(page, 'Zespół i rola')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('step')).toBe('account');
});

test('@phone the account of someone who starts later: text message, invitation until after the first day, signature', async ({ page }) => {
  const inDays = (n: number) => new Date(Date.now() + n * 24 * 3600_000).toISOString();
  await backend.as({ ...OFFICE, apps: [...OFFICE.apps, 'edit-users'] });
  backend.mailboxDomains.push('example.com');
  backend.onboarding.tasks.push({ ...backend.onboarding.tasks[0], id: userId(TRADER), stage: 'phone', title: 'Start the iPhone' });
  backend.onboarding.equipment[0].notes = 'Check where it is';
  await startList(page);
  await openMenu(page, 'Działania na tym wdrożeniu');
  await page.getByRole('menuitem', { name: 'Zmień dane' }).click();
  await page.getByRole('dialog').getByLabel('Data startu').fill(inDays(10).slice(0, 10));
  await page.getByRole('dialog').getByRole('button', { name: 'Zapisz' }).click();
  await expect(page.getByText(`start ${formatDayPl(inDays(10).slice(0, 10))}`)).toBeVisible();
  await page.getByLabel('Odłóż sprzęt', { exact: true }).selectOption({ label: 'Laptop: TestBook Air · TB_001' });
  await expect(page.getByText('Uwaga w bazie: Check where it is')).toBeVisible();

  await openStep(page, /Konta/);
  await expect(page.getByText('Telefon nie jest jeszcze gotowy.')).toBeVisible();
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('nina@example.com');
  await page.getByLabel('Powtórz e-mail').fill('nina@example.com');
  await next(page);
  await page.getByLabel('Telefon komórkowy', { exact: true }).pressSequentially('+48 600 100 200');
  for (let i = 0; i < 5 && !(await heading(page, 'Skrzynka firmowa').isVisible()); i++) await next(page);
  await expect(page.getByRole('checkbox', { name: /Wyślij hasło do skrzynki SMS-em/ })).toBeChecked();
  await expect(page.getByLabel('Numer, na który wysłać hasło')).toHaveValue('+48 600 100 200');
  for (let i = 0; i < 5 && !(await heading(page, 'Logowanie').isVisible()); i++) await next(page);
  await expect(page.getByText(`który działa do ${formatDayPl(inDays(12).slice(0, 10))}`)).toBeVisible();
  await next(page);
  await page.getByRole('button', { name: 'Wyślij zaproszenie' }).click();
  await page.getByRole('button', { name: /^Tak, / }).click();
  const invited = page.getByText('Zaproszenie wysłane na nina@example.com');
  await expect(page.getByText('Telefon nie jest jeszcze gotowy.')).toHaveCount(0);
  await expect.poll(() => invited.evaluate((e) => e.getBoundingClientRect().top)).toBeGreaterThan(60);
  await expect(page.getByRole('link', { name: 'Konto', exact: true })).toBeVisible();
  await fits(page);
});

test('nothing to hand over: no handover card for someone without company equipment', async ({ page }) => {
  backend.onboarding.tasks.push({ ...backend.onboarding.tasks[4], id: userId(TRADER), title: 'First sign-in', scope: 'any', auto: null });
  await startList(page, 'Bez sprzętu firmowego');
  await openStep(page, /Przekazanie/);
  await expect(page.getByRole('checkbox', { name: 'First sign-in' })).toBeVisible();
  await expect(heading(page, 'Karta przekazania')).toHaveCount(0);
});

// Paweł 28.12.2026: the days of leave are set with the account; the whole onboarding is in Polish.
test('@phone the account step sets the days of leave, in Polish', async ({ page }) => {
  await backend.as({ ...OFFICE, apps: ['create-users', 'news', 'leave'] });
  await startList(page);
  await next(page);
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('nina@example.org');
  await page.getByLabel('Powtórz e-mail').fill('nina@example.org');
  await next(page);
  await page.getByLabel('Data startu').fill('2099-07-01');
  for (let i = 0; i < 5 && !(await heading(page, 'Aplikacje i dostęp').isVisible()); i++) await next(page);
  await expect(page.getByLabel('Dni urlopu w roku')).toHaveValue('26');
  await expect(page.getByLabel('Dni urlopu w 2099')).toHaveAttribute('placeholder', '13');
  await page.getByLabel('Dni urlopu w roku').fill('70');
  await next(page);
  await expect(page.getByText('Dni urlopu: liczba od 0 do 60, co pół dnia.')).toBeVisible();
  await page.getByLabel('Dni urlopu w roku').fill('20');
  await fits(page);
  // Door codes come with "Create user accounts".
  await next(page);
  await expect(heading(page, 'Kody do drzwi')).toBeVisible();
  for (let i = 0; i < 5 && !(await heading(page, 'Sprawdź i utwórz').isVisible()); i++) await next(page);
  await expect(page.getByText('Urlop: 20 dni w roku, w 2099: 10')).toBeVisible();
  await page.getByRole('button', { name: 'Wyślij zaproszenie' }).click();
  await expect(page.getByRole('dialog')).toContainText('Nie da się cofnąć: zaproszenia.');
  await page.getByRole('button', { name: /^Tak, / }).click();
  await expect(page.getByText('Zaproszenie wysłane na nina@example.org')).toBeVisible();
  expect(backend.accountChanges.find((c) => c.body.onboardingId)?.body.leave).toEqual({ annualDays: 20, firstYearDays: 10 });
});

// Paweł 29.12.2026: the last question before the account was one block of text; now one topic per row.
test('@phone the last question before the account has a row for each thing', async ({ page }) => {
  backend.mailboxDomains.push('example.org');
  backend.microsoftDomains.push('example.org');
  backend.microsoftLicenses.push({ id: 'sku-standard', name: 'Microsoft 365 Business Standard', total: 16, free: 1 });
  await backend.as({ ...OFFICE, apps: ['create-users', 'news', 'leave', 'contracts', 'apex-chat'] });
  await startList(page);
  await next(page);
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('nina@example.org');
  await page.getByLabel('Powtórz e-mail').fill('nina@example.org');
  await next(page);
  await page.getByLabel('Telefon komórkowy').fill('+48 600 100 200');
  for (let i = 0; i < 8 && !(await heading(page, 'Sprawdź i utwórz').isVisible()); i++) await next(page);
  await page.getByRole('button', { name: 'Wyślij zaproszenie' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('term')).toHaveText(['Zaproszenie', 'Aplikacje', 'Urlop', 'Skrzynka firmowa', 'Microsoft 365', 'HubSpot']);
  await expect(dialog.getByRole('definition').filter({ hasText: 'Hasło do niej pójdzie SMS-em na +48 600 100 200' })).toBeVisible();
  await expect(dialog.getByText('Nie da się cofnąć: zaproszenia, skrzynki i konta Microsoft 365.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Tak, wyślij zaproszenie' })).toBeInViewport();
  await fits(page);
});

// Paweł 29.12.2026: a task crossed out on the list still asked for the account, because the form had its own tick.
test('@phone HubSpot crossed out on the list is unticked in the form too', async ({ page }) => {
  backend.onboarding.tasks.push({ ...backend.onboarding.tasks[1], id: '00000000-0000-4000-8000-0000000000f1', title: 'Konto HubSpot', auto: 'hubspot' });
  await backend.as({ ...OFFICE, apps: ['create-users', 'news'] });
  await startList(page);
  await next(page);
  await page.getByRole('button', { name: 'Działania: Konto HubSpot' }).click();
  await page.getByRole('menuitem', { name: 'Niepotrzebne dla tej osoby' }).click();
  await expect(page.getByRole('listitem', { name: 'Konto HubSpot' })).toContainText('Niepotrzebne');
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('nina@example.org');
  await page.getByLabel('Powtórz e-mail').fill('nina@example.org');
  for (let i = 0; i < 5 && !(await heading(page, 'Aplikacje i dostęp').isVisible()); i++) await next(page);
  const box = page.getByRole('checkbox', { name: /^Potrzebuje konta HubSpot/ });
  await expect(box).not.toBeChecked();
  await page.getByRole('button', { name: 'Działania: Konto HubSpot' }).click();
  await page.getByRole('menuitem', { name: 'Jednak potrzebne' }).click();
  await expect(box).toBeChecked();
});

test('Add user without a list starts one, or none', async ({ page }) => {
  await page.goto('/users/new');
  await expect(page.getByText('Set it up first')).toBeVisible();
  await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('new.one@example.org');
  await page.getByLabel('Repeat e-mail').fill('new.one@example.org');
  await page.getByLabel('Full name').fill('New One');
  await next(page);
  await page.getByLabel('Onboarding list').selectOption('No company equipment');
  for (let i = 0; i < 10 && !(await heading(page, 'Check and create').isVisible()); i++) await next(page);
  await expect(page.getByText('Onboarding list: No company equipment')).toBeVisible();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await page.getByRole('button', { name: /^Yes, / }).click();
  await expect(page.getByRole('link', { name: 'open the onboarding list' })).toBeVisible();
  expect(backend.onboarding.lists[0]).toMatchObject({ fullName: 'New One', laptop: 'none', userId: expect.any(String) });
});

test('@phone the register: search, hand over, take back, add, history', async ({ page }) => {
  await page.goto('/equipment');
  const monitor = page.getByRole('listitem', { name: 'Test Monitor 27 · TM_001' });
  await expect(monitor.getByText('Take back')).toBeVisible();
  await page.getByRole('button', { name: 'To take back (1)' }).click();
  await expect(page.getByRole('listitem', { name: /TestBook/ })).toHaveCount(0);
  await openMenu(page, 'Actions for Test Monitor 27');
  await page.getByRole('menuitem', { name: 'Returned' }).click();
  await page.getByRole('button', { name: 'Returned', exact: true }).click();
  await page.getByRole('button', { name: /^All/ }).click();
  await expect(monitor.getByText('Available')).toBeVisible();

  await openMenu(page, 'Actions for Test Mouse');
  await page.getByRole('menuitem', { name: 'Hand over' }).click();
  await page.getByRole('dialog').getByLabel('Person').selectOption({ label: TRADER.name });
  await page.getByRole('dialog').getByRole('button', { name: 'Hand over' }).click();
  await expect(page.getByRole('listitem', { name: 'Test Mouse · TX_001' }).getByText(TRADER.name)).toBeVisible();
  expect(backend.onboarding.equipment.find((e) => e.code === 'TX_001')).toMatchObject({ holderId: userId(TRADER) });
  await openMenu(page, 'Actions for Test Mouse');
  await page.getByRole('menuitem', { name: 'History' }).click();
  await expect(page.getByText(`Handed over to ${TRADER.name}`)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();

  await page.getByRole('button', { name: 'Add a device' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type').selectOption('Phone');
  await dialog.getByLabel('Model').fill('TestPhone 16');
  await dialog.getByLabel('Sticker code').fill('tb_001');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Another device already has the code tb_001.');
  await dialog.getByLabel('Sticker code').fill('TP_001');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByLabel('Search equipment').fill('phone tp');
  await expect(page.getByRole('listitem', { name: 'TestPhone 16 · TP_001' })).toBeVisible();
  await expect(page.getByRole('listitem', { name: /Mouse/ })).toHaveCount(0);
  await fits(page);
});

test('@phone a device taken by someone else meanwhile, details changed, the list deleted', async ({ page }) => {
  await startList(page);
  await page.getByLabel('Odłóż sprzęt', { exact: true }).selectOption({ label: 'Laptop: TestBook Air · TB_001' });
  backend.onboarding.equipment[0].status = 'repair';
  await page.getByRole('button', { name: 'Zarezerwuj' }).click();
  await expect(page.getByText('Ktoś właśnie zmienił ten sprzęt.')).toBeVisible();
  await openMenu(page, 'Działania na tym wdrożeniu');
  await page.getByRole('menuitem', { name: 'Zmień dane' }).click();
  await page.getByRole('dialog').getByLabel('Sprzęt').selectOption('Bez sprzętu firmowego');
  await page.getByRole('dialog').getByRole('button', { name: 'Zapisz' }).click();
  await expect(page.getByRole('listitem', { name: 'Set up the MacBook' })).toHaveCount(0);
  await expect(page.getByText('Zrobione: 0 z 2')).toBeVisible();
  await expect(step(page).getByRole('button', { name: /Laptop/ })).toHaveCount(0);
  await openMenu(page, 'Działania na tym wdrożeniu');
  await page.getByRole('menuitem', { name: 'Usuń' }).click();
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect(page.getByText('Nikogo teraz nie wdrażamy.')).toBeVisible();
});

// Paweł 28.12.2026: a started card goes away straight from the list.
test('@phone a started onboarding is deleted from the list of new people', async ({ page }) => {
  await startList(page);
  await page.getByLabel('Odłóż sprzęt', { exact: true }).selectOption({ label: 'Laptop: TestBook Air · TB_001' });
  await page.getByRole('button', { name: 'Zarezerwuj' }).click();
  await expect(page.getByRole('button', { name: /^Zwolnij/ })).toBeVisible();
  await page.goto('/onboarding');
  const card = page.getByRole('listitem', { name: 'Nina Newcomer' });
  await openMenu(page, 'Działania: Nina Newcomer');
  await page.getByRole('menuitem', { name: 'Usuń' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Anuluj' }).click();
  await expect(card).toBeVisible();
  await fits(page);
  await openMenu(page, 'Działania: Nina Newcomer');
  await page.getByRole('menuitem', { name: 'Usuń' }).click();
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect(card).toHaveCount(0);
  expect(backend.onboarding.lists).toEqual([]);
  expect(backend.onboarding.equipment[0]).toMatchObject({ status: 'available', onboardingId: null });
});

test('@phone the task list: a new task is on the next list', async ({ page }) => {
  await page.goto('/onboarding/tasks');
  await page.getByRole('button', { name: 'Dodaj zadanie' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Zadanie').fill('Order business cards');
  await dialog.getByLabel('Etap').selectOption('Dostęp do narzędzi');
  await dialog.getByLabel('Termin w dniach roboczych').fill('99');
  await dialog.getByRole('button', { name: 'Zapisz' }).click();
  await expect(dialog.getByRole('alert')).toContainText('od -30 do 90');
  await dialog.getByLabel('Termin w dniach roboczych').fill('5');
  await dialog.getByRole('button', { name: 'Zapisz' }).click();
  await expect(page.getByRole('listitem', { name: 'Order business cards' }).getByText('5 dni roboczych po starcie')).toBeVisible();
  await openMenu(page, 'Działania: Create the Intranet account');
  await expect(page.getByRole('menuitem', { name: /Usuń/ })).toBeDisabled();
  await startList(page, 'Bez sprzętu firmowego');
  await openStep(page, /Narzędzia/);
  await expect(page.getByRole('listitem', { name: 'Order business cards' })).toBeVisible();
});

test('without the permission there is no tile and no page', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/onboarding');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: /Onboarding/ })).toHaveCount(0);
});

// Paweł 28.12.2026: administration corrects the register, and people see what they have on their profile.
test('@phone a device passes to another person in one step, and its new holder sees it on My profile', async ({ page }) => {
  await backend.as({ ...OFFICE, apps: [...OFFICE.apps, 'edit-users'] });
  const tia = backend.people.find((p) => p.email === TRADER.email)!;
  await page.goto('/equipment');
  await openMenu(page, 'Actions for Test Monitor 27');
  await page.getByRole('menuitem', { name: 'Change the person' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Now with Gone Person.')).toBeVisible();
  await dialog.getByLabel('Person').selectOption({ label: tia.name! });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('listitem', { name: 'Test Monitor 27' }).getByText(tia.name!)).toBeVisible();

  await page.goto(`/users/${tia.id}`);
  await expect(page.getByRole('list', { name: 'Company equipment' }).getByText('Test Monitor 27')).toBeVisible();

  backend.onboarding.equipment[1].notes = 'Only for the register';
  await backend.as(TRADER);
  await page.goto('/profile');
  await expect(page.getByRole('list', { name: 'Company equipment' }).getByText('Monitor · TM_001')).toBeVisible();
  await expect(page.getByText('Tell administration.')).toBeVisible();
  await expect(page.getByText('Only for the register')).toHaveCount(0);
  await fits(page);
});

// Paweł 28.12.2026: a module of its own, with filters and groups.
test('@phone the register filters, groups and sorts, and the address keeps the view', async ({ page }) => {
  await backend.as({ email: 'eve.register@example.com', name: 'Eve Register', role: 'user', apps: ['equipment'] });
  Object.assign(backend.onboarding.equipment[2], { status: 'assigned', holderId: userId(TRADER), holderName: TRADER.name, notes: 'Sticker worn off' });
  await page.goto('/equipment');
  const devices = page.getByRole('main').getByRole('listitem', { name: /Test/ });
  const filters = page.getByRole('button', { name: /^Filters and groups/ });
  if (await filters.isVisible()) await filters.click();
  await expect(page.getByRole('region', { name: 'Laptop' }).getByRole('listitem')).toHaveCount(1);
  await fits(page);

  await page.getByLabel('Group by').selectOption('Person');
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([/Gone Person\s*\(1\)/, new RegExp(`${TRADER.name}\\s*\\(1\\)`), /Nobody\s*\(1\)/]);
  await page.getByRole('button', { name: /^Gone Person/ }).click();
  await expect(devices).toHaveCount(2);
  await page.getByRole('button', { name: 'Close all groups' }).click();
  await expect(devices).toHaveCount(0);
  await page.getByRole('button', { name: 'Open all groups' }).click();
  await expect(devices).toHaveCount(3);

  await page.getByLabel('To check').selectOption('With a note');
  await expect(devices).toHaveCount(1);
  await expect(page.getByRole('status').filter({ hasText: '1 of 3 devices' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'All (1)' })).toBeVisible();
  await page.reload();
  await expect(devices).toHaveCount(1);
  await expect(devices.getByText('Sticker worn off')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(devices).toHaveCount(3);

  await page.getByLabel('Search equipment').pressSequentially('test monitor');
  await expect(devices).toHaveCount(1);
  await expect(page).toHaveURL(/q=test\+monitor/);
  await fits(page);

  // Onboarding itself stays closed to someone with Equipment alone.
  await page.goto('/onboarding');
  await expect(page).toHaveURL('/');
});

test('the address the register had in Onboarding leads to Equipment', async ({ page }) => {
  await page.goto('/onboarding/equipment');
  await expect(page).toHaveURL('/equipment');
  await expect(page.getByRole('link', { name: 'Equipment', exact: true }).first()).toBeVisible();
});

// Paweł's tests on phones and tablets of 27.12.2026.
for (const [name, size] of Object.entries({ 'a small phone': { width: 320, height: 568 }, 'a phone': { width: 393, height: 659 }, 'a phone sideways': { width: 734, height: 343 }, 'a tablet': { width: 768, height: 1024 }, 'a tablet sideways': { width: 1194, height: 834 } })) {
  test.describe(name, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });
    test('the account step: nothing covers "Next" or the step name, and nothing runs off the screen', async ({ page }) => {
      backend.mailboxDomains.push('example.com');
      backend.microsoftDomains.push('example.com');
      await backend.as({ ...OFFICE, apps: [...OFFICE.apps, 'apex-chat'] });
      const inSight = (l: Locator) => l.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return [0.1, 0.5, 0.9].every((x) => e.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)));
      });
      const sideways = () => page.evaluate(() => document.documentElement.scrollWidth);
      await startList(page);
      await expect(page.getByRole('button', { name: 'Ask AI Assistant' })).toHaveCount(0);
      await next(page);
      await page.getByRole('textbox', { name: 'E-mail', exact: true }).fill('aleksandra.wisniewska@example.com');
      await page.getByLabel('Powtórz e-mail').fill('aleksandra.wisniewska@example.com');
      const account = page.getByRole('navigation', { name: 'Kroki zakładania konta' });
      for (let i = 2; !(await heading(page, 'Sprawdź i utwórz').isVisible()); i++) {
        await next(page);
        await expect(account.getByText(`Krok ${i} z`)).toBeVisible();
        await expect.poll(() => inSight(account.getByText(`Krok ${i} z`))).toBe(true);
        await expect.poll(() => inSight(page.locator('form button[type=submit]'))).toBe(true);
        if (await page.getByLabel('Telefon komórkowy', { exact: true }).isVisible()) await page.getByLabel('Telefon komórkowy', { exact: true }).fill('+48 600 100 200');
        expect(await sideways()).toBeLessThanOrEqual(size.width);
      }
      await page.getByRole('button', { name: 'Wyślij zaproszenie' }).click();
      await page.getByRole('button', { name: /^Tak, / }).click();
      const invited = page.getByText('Zaproszenie wysłane na aleksandra.wisniewska@example.com');
      await expect.poll(() => invited.evaluate((e) => e.getBoundingClientRect().top)).toBeGreaterThan(60);
      expect(await invited.evaluate((e) => e.getBoundingClientRect().top)).toBeLessThan(size.height);
      expect(await sideways()).toBeLessThanOrEqual(size.width);
    });
  });
}
