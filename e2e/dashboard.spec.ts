/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend } from './backend';

// Home page: the calendar widget (who is away, holidays and the company's Google Calendar: every event with "Full
// calendar", only those marked "Visible to everyone" for the others, decision of 9.12.2026). See e2e/backend.ts for what the fake server answers.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const calendar = (page: import('@playwright/test').Page) => page.getByRole('region', { name: 'Calendar' });

/** Edit and Delete of an event are in its details (9.12.2026: the widget keeps only "Add event"). */
async function eventAction(page: import('@playwright/test').Page, title: string, action: 'Edit' | 'Delete') {
  await page.getByRole('button', { name: `Details of ${title}` }).first().click();
  await page.getByRole('dialog', { name: title }).getByRole('button', { name: action }).click();
}

test('an administrator sees who is away and the company calendar, and can move by weeks', async ({ page }) => {
  // No ends of contracts from Employee files (e2e/employeeFiles.spec.ts), so the next week is empty.
  backend.employeeFiles.documents = [];
  await backend.as(BOARD);
  await page.goto('/');
  const widget = calendar(page);
  await expect(widget.getByText('Today ·')).toBeVisible();
  await expect(widget.getByText('Meeting Board')).toBeVisible();
  await expect(widget.getByText('09:00–10:00')).toBeVisible();
  await expect(widget.getByText('Business trip').first()).toBeVisible();
  // The absence lasts two days, so it is on today and tomorrow.
  await expect(widget.getByText('Tom Trader')).toHaveCount(2);

  await widget.getByRole('button', { name: 'Next week' }).click();
  await expect(widget.getByText('Nothing in the calendar these days.')).toBeVisible();
  await widget.getByRole('button', { name: 'Today' }).click();
  await expect(widget.getByText('Meeting Board')).toBeVisible();
});

test('a person with Leave sees who is away without the type, and only the events for everyone', async ({ page }) => {
  await backend.as({ ...TRADER, apps: ['contracts', 'leave'] });
  await page.goto('/');
  const widget = calendar(page);
  await expect(widget.getByText('Tom Trader').first()).toBeVisible();
  await expect(widget.getByText('Absent').first()).toBeVisible();
  await expect(widget.getByText('Christmas party')).toBeVisible();
  await expect(widget.getByText('Meeting Board')).toHaveCount(0);
  await expect(widget.getByText('Business trip')).toHaveCount(0);
  await widget.getByRole('button', { name: 'Details of Christmas party' }).click();
  await expect(page.getByRole('dialog', { name: 'Christmas party' }).getByText('Visible to everyone')).toBeVisible();
});

test('"Full calendar" shows every event and the type of leave to a person who is not an administrator (9.12.2026)', async ({ page }) => {
  await backend.as({ ...TRADER, apps: ['contracts', 'leave', 'calendar-all', 'calendar-events'] });
  await page.goto('/');
  const widget = calendar(page);
  await expect(widget.getByText('Meeting Board')).toBeVisible();
  await expect(widget.getByText('Business trip').first()).toBeVisible();
  await widget.getByRole('button', { name: 'Details of Meeting Board' }).click();
  await expect(page.getByRole('dialog', { name: 'Meeting Board' }).getByText('Full calendar only')).toBeVisible();
  await page.keyboard.press('Escape');
  // An event added for everyone stays marked so when edited.
  await widget.getByRole('button', { name: 'Add event' }).click();
  const add = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
  await add.getByLabel('Title').fill('Office closed');
  await add.getByLabel('Visible to everyone').check();
  await add.getByRole('button', { name: 'Add event' }).click();
  await expect(add).toHaveCount(0);
  await eventAction(page, 'Office closed', 'Edit');
  await expect(page.getByRole('dialog', { name: 'Edit the event' }).getByLabel('Visible to everyone')).toBeChecked();
});

test('without Leave, Full calendar or Add calendar events there is no calendar', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  // A quote under the greeting, fetched by the hub's server (ZenQuotes), with its author and the source.
  const welcome = page.getByRole('region', { name: 'Welcome' });
  await expect(welcome.locator('blockquote')).toHaveText('“Keep going.”');
  await expect(welcome.getByText('— Test Author')).toBeVisible();
  await expect(welcome.getByRole('link', { name: 'ZenQuotes' })).toBeVisible();
  await expect(calendar(page)).toHaveCount(0);
});

test('@phone the calendar shows only the days with entries on a phone, all seven on a wide screen', async ({ page, isMobile }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const widget = calendar(page);
  await expect(widget.getByText('Meeting Board')).toBeVisible();
  await expect(widget.locator('ol > li:visible')).toHaveCount(isMobile ? 2 : 7);
  // Nothing sticks out of the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the latest news are right under the greeting and the door codes, before the other widgets', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const news = page.getByRole('region', { name: 'Latest news' });
  await expect(news.getByText('Team breakfast')).toBeVisible();
  await expect(calendar(page)).toBeVisible();
  // Right after the greeting card: Office door codes (collapsed, 3.12.2026), then Latest news.
  const order = await page.getByRole('region', { name: 'Welcome' }).evaluate((el) => [el.nextElementSibling, el.nextElementSibling?.nextElementSibling].map((e) => e?.getAttribute('aria-labelledby')));
  expect(order).toEqual(['widget-door-codes', 'section-latest-news']);
});

test('an administrator adds an event to the company calendar and deletes it again (30.11.2026)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const widget = calendar(page);
  await widget.getByRole('button', { name: 'Add event' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
  // A time that ends before it starts is refused with a message.
  await dialog.getByLabel('Title').fill('Supplier visit');
  await dialog.getByLabel('From').fill('15:00');
  await dialog.getByLabel('To', { exact: true }).fill('14:00');
  await dialog.getByRole('button', { name: 'Add event' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('The event has to end after it starts.');
  await dialog.getByLabel('To', { exact: true }).fill('16:30');
  // The place comes from the address suggestions of the map (Photon, OpenStreetMap; answered here by the test).
  await page.route('https://photon.komoot.io/api/**', (route) =>
    route.fulfill({ json: { features: [{ properties: { name: 'Conference Centre', street: 'Main Street', housenumber: '5', postcode: '00-001', city: 'Sample Town', country: 'Poland' } }] } }));
  await dialog.getByLabel('Place (optional)').fill('Conference');
  await dialog.getByRole('option', { name: 'Conference Centre, Main Street 5, 00-001 Sample Town, Poland' }).click();
  await expect(dialog.getByLabel('Place (optional)')).toHaveValue('Conference Centre, Main Street 5, 00-001 Sample Town, Poland');
  // Every week, until a day; the form refuses repeating an event of several days.
  await dialog.getByLabel('Repeats').selectOption('weekly');
  await dialog.getByLabel('Until (optional)').fill(shiftDayIso(60));
  await dialog.getByRole('button', { name: 'Add event' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(widget.getByText('Supplier visit')).toBeVisible();
  await expect(widget.getByText('15:00–16:30')).toBeVisible();
  await expect(widget.getByLabel('Repeats')).toBeVisible();
  await expect(widget.getByRole('link', { name: /Conference Centre/ })).toHaveAttribute('href', /google\.com\/maps\/search/);
  // Edit event (30.11.2026): the form opens with what was saved; the change is shown at once.
  await eventAction(page, 'Supplier visit', 'Edit');
  const editDialog = page.getByRole('dialog', { name: 'Edit the event' });
  await expect(editDialog.getByLabel('Title')).toHaveValue('Supplier visit');
  await expect(editDialog.getByLabel('Repeats')).toHaveValue('weekly');
  await expect(editDialog.getByText('The changes apply to every repeat of this event.')).toBeVisible();
  await editDialog.getByLabel('Title').fill('Supplier audit');
  await editDialog.getByLabel('Repeats').selectOption('none');
  await editDialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(editDialog).toHaveCount(0);
  await expect(widget.getByText('Supplier audit')).toBeVisible();
  await expect(widget.getByLabel('Repeats')).toHaveCount(0);
  // The widget has no Edit or Delete beside the events (9.12.2026): they are in the details.
  await expect(widget.getByRole('button', { name: /^(Edit|Delete) / })).toHaveCount(0);
  await eventAction(page, 'Supplier audit', 'Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(widget.getByText('Supplier audit')).toHaveCount(0);
});

test('a click on an event opens its details; its author also gets Edit and Delete there (1.12.2026)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const widget = calendar(page);
  // An event from Google: when, place, description.
  await widget.getByRole('button', { name: 'Details of Meeting Board' }).click();
  const details = page.getByRole('dialog', { name: 'Meeting Board' });
  await expect(details.getByText(/09:00–10:00/)).toBeVisible();
  await expect(details.getByRole('link', { name: 'Rzeszów' })).toHaveAttribute('href', /google\.com\/maps\/search/);
  await expect(details.getByText(/Agenda:\s+1\. Budget\s+2\. Hiring/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);
  // An event added here: who added it, and Edit opens the form.
  await widget.getByRole('button', { name: 'Add event' }).click();
  const add = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
  await add.getByLabel('Title').fill('Team lunch');
  await add.getByLabel('Description (optional)').fill('Pizza for everyone.');
  await add.getByRole('button', { name: 'Add event' }).click();
  await expect(add).toHaveCount(0);
  await widget.getByRole('button', { name: 'Details of Team lunch' }).click();
  const mine = page.getByRole('dialog', { name: 'Team lunch' });
  await expect(mine.getByText('Pizza for everyone.')).toBeVisible();
  await expect(mine.getByText('Added by Bo Board')).toBeVisible();
  await mine.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit the event' }).getByLabel('Title')).toHaveValue('Team lunch');
});

test('an administrator changes and deletes events made in Google Calendar too (9.12.2026)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const widget = calendar(page);
  await eventAction(page, 'Meeting Board', 'Edit');
  const edit = page.getByRole('dialog', { name: 'Edit the event' });
  await expect(edit.getByText(/Made in Google Calendar\. Only what you change here is saved/)).toBeVisible();
  await expect(edit.getByLabel('Title')).toHaveValue('Meeting Board');
  await edit.getByLabel('Title').fill('Board meeting');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toHaveCount(0);
  await expect(widget.getByText('Board meeting')).toBeVisible();
  await eventAction(page, 'Christmas party', 'Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(widget.getByText('Christmas party')).toHaveCount(0);
});

test('inviting people to an event: they see it, answer Going and open it from the link (9.12.2026)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const widget = calendar(page);
  await widget.getByRole('button', { name: 'Add event' }).click();
  const add = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
  await add.getByLabel('Title').fill('Strategy workshop');
  // Only people of the Intranet who see the calendar; typing a name lists them, × takes one away again.
  await add.getByLabel('Find a person to invite').fill('tia');
  await add.getByRole('button', { name: 'Tia Trade' }).click();
  await add.getByLabel('Find a person to invite').fill('tom');
  await add.getByRole('button', { name: 'Tom Trader' }).click();
  await add.getByRole('button', { name: 'Remove Tia Trade' }).click();
  await expect(add.getByRole('list', { name: 'Invited' }).getByRole('listitem')).toHaveText(['Tom Trader']);
  await add.getByRole('button', { name: 'Add event' }).click();
  await expect(add).toHaveCount(0);
  await widget.getByRole('button', { name: 'Details of Strategy workshop' }).click();
  const details = page.getByRole('dialog', { name: 'Strategy workshop' });
  await expect(details.getByRole('list', { name: 'Invited people' })).toContainText('Tom Trader');
  await expect(details.getByLabel('No answer yet')).toBeVisible();
  // The author is not invited: no answer buttons.
  await expect(details.getByRole('group', { name: 'Your answer' })).toHaveCount(0);
  await details.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit the event' }).getByRole('list', { name: 'Invited' })).toContainText('Tom Trader');

  // Tom has only Leave: the event is not "Visible to everyone", but he is invited, so he sees it and answers.
  await backend.as({ ...TRADER, apps: ['contracts', 'leave'] });
  await page.goto('/');
  await calendar(page).getByRole('button', { name: 'Details of Strategy workshop' }).click();
  const invited = page.getByRole('dialog', { name: 'Strategy workshop' });
  const answer = invited.getByRole('group', { name: 'Your answer' });
  await expect(answer).toContainText('You are invited. Are you going?');
  await expect(answer.getByRole('link', { name: 'Add to my Google Calendar' })).toHaveAttribute('href', /calendar\.google\.com\/calendar\/render\?action=TEMPLATE&text=Strategy\+workshop/);
  await answer.getByRole('button', { name: 'Going', exact: true }).click();
  await expect(answer).toContainText('Your answer: Going');
  await expect(answer.getByRole('button', { name: 'Going', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(invited.getByLabel('Going', { exact: true }).first()).toBeVisible();

  // The link of the notification and the e-mail opens the event in the Calendar module.
  await page.goto(`/calendar?event=event-added-1&day=${shiftDayIso(0)}`);
  await expect(page.getByRole('dialog', { name: 'Strategy workshop' })).toBeVisible();
  await expect(page).toHaveURL(/\/calendar$/);
});

test('a person who is not an administrator cannot change events made in Google Calendar', async ({ page }) => {
  await backend.as({ ...TRADER, apps: ['contracts', 'leave', 'calendar-all', 'calendar-events'] });
  await page.goto('/');
  await calendar(page).getByRole('button', { name: 'Details of Meeting Board' }).click();
  const details = page.getByRole('dialog', { name: 'Meeting Board' });
  await expect(details.getByRole('button', { name: 'Close' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Delete' })).toHaveCount(0);
});

test('labels of events: managed in the Calendar module, chosen when adding an event, shown with their colour (9.12.2026)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const widget = calendar(page);
  // The widget keeps only "Add event"; the labels are in Calendar → Labels.
  await expect(widget.getByRole('button', { name: 'Labels' })).toHaveCount(0);
  await widget.getByRole('link', { name: 'Open the calendar' }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await page.getByRole('navigation', { name: 'Calendar' }).getByRole('link', { name: 'Labels' }).click();
  await expect(page).toHaveURL(/\/calendar\/labels$/);
  await expect(page.getByLabel('Name')).toHaveValue('Trade fair');
  await page.getByLabel('New label', { exact: true }).fill('Trade fair');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('A label with this name already exists.')).toBeVisible();
  await page.getByLabel('New label', { exact: true }).fill('Training');
  await page.getByRole('radiogroup', { name: 'Colour of the new label' }).getByRole('radio', { name: 'Grape' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByTestId('label-row')).toHaveCount(2);

  await page.getByRole('link', { name: 'Home' }).first().click();
  await widget.getByRole('button', { name: 'Add event' }).click();
  const add = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
  await add.getByLabel('Title').fill('Excel course');
  await add.getByRole('group', { name: 'Label (optional)' }).getByText('Training').click();
  await expect(add.getByRole('radio', { name: 'Training' })).toBeChecked();
  await add.getByRole('button', { name: 'Add event' }).click();
  await expect(add).toHaveCount(0);
  const entry = widget.locator('li[data-kind="event"]').filter({ hasText: 'Excel course' });
  await expect(entry.getByText('· Training')).toBeVisible();
  await expect(entry).toHaveCSS('border-left-color', 'rgb(142, 36, 170)');
  await widget.getByRole('button', { name: 'Details of Excel course' }).click();
  await expect(page.getByRole('dialog', { name: 'Excel course' }).getByText('Training')).toBeVisible();
});

test('the Calendar module shows the month; Add event and the details work there too (9.12.2026)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
  const month = page.getByTestId('calendar-month');
  await expect(month.getByText('Meeting Board')).toBeVisible();
  await expect(month.getByText('Tom Trader').first()).toBeVisible();
  await page.getByRole('button', { name: 'Add event' }).click();
  const add = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
  await add.getByLabel('Title').fill('Stocktaking');
  await add.getByRole('button', { name: 'Add event' }).click();
  await expect(add).toHaveCount(0);
  await month.getByRole('button', { name: 'Details of Stocktaking' }).click();
  await expect(page.getByRole('dialog', { name: 'Stocktaking' }).getByRole('button', { name: 'Edit' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Two months on: at the end of a month the next one's grid still shows today.
  await page.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(month.getByText('Meeting Board')).toHaveCount(0);
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(month.getByText('Meeting Board')).toBeVisible();
});

test('resting the mouse on an event shows a card with its details, in the widget and in the Calendar module (10.12.2026)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const peek = page.getByRole('tooltip');
  const meeting = calendar(page).getByRole('button', { name: 'Details of Meeting Board' });
  await meeting.hover();
  await expect(peek).toBeVisible();
  await expect(peek.getByText('Meeting Board')).toBeVisible();
  await expect(peek.getByText('Rzeszów')).toBeVisible();
  await expect(peek.getByText(/Agenda:/)).toBeVisible();
  await expect(peek.getByText('Click for details')).toBeVisible();
  await expect(meeting).toHaveAttribute('aria-describedby', 'calendar-event-peek');
  // Moving away takes it away; a click opens the full details without the card.
  await page.mouse.move(0, 0);
  await expect(peek).toHaveCount(0);
  await meeting.hover();
  await expect(peek).toBeVisible();
  await meeting.click();
  await expect(page.getByRole('dialog', { name: 'Meeting Board' })).toBeVisible();
  await expect(peek).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.goto('/calendar');
  await page.getByTestId('calendar-month').getByRole('button', { name: 'Details of Christmas party' }).hover();
  await expect(peek.getByText('Christmas party')).toBeVisible();
  // The card stays inside the window.
  const box = (await peek.boundingBox())!;
  const size = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(size.width);
  expect(box.y + box.height).toBeLessThanOrEqual(size.height);
});

test('@phone on a phone a tap opens the details of an event, with no card on hover (10.12.2026)', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'touch screens only');
  await backend.as(BOARD);
  await page.goto('/');
  await calendar(page).getByRole('button', { name: 'Details of Meeting Board' }).tap();
  await expect(page.getByRole('dialog', { name: 'Meeting Board' })).toBeVisible();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('only "Manage calendar labels" (and administrators) get the Labels tab of the Calendar module', async ({ page }) => {
  await backend.as({ ...TRADER, apps: ['contracts', 'leave', 'calendar-events'] });
  await page.goto('/calendar');
  await expect(page.getByRole('button', { name: 'Add event' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Labels' })).toHaveCount(0);
});

test('without the calendar widget there is no Calendar module either', async ({ page }) => {
  await backend.as({ ...TRADER, apps: ['contracts'] });
  await page.goto('/calendar');
  await expect(page).toHaveURL(/\/$/);
});

test('"Add calendar events" gives the button to a person without Full calendar', async ({ page }) => {
  await backend.as({ ...TRADER, apps: ['contracts', 'leave', 'calendar-events'] });
  await page.goto('/');
  await expect(calendar(page).getByRole('button', { name: 'Add event' })).toBeVisible();
});

test('people without the company calendar cannot add events', async ({ page }) => {
  await backend.as({ ...TRADER, apps: ['contracts', 'leave'] });
  await page.goto('/');
  await expect(calendar(page).getByText('Tom Trader').first()).toBeVisible();
  await expect(calendar(page).getByRole('button', { name: 'Add event' })).toHaveCount(0);
});

/** A day N days from today, YYYY-MM-DD. */
function shiftDayIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// Contracts widget (1.12.2026, Paweł's ask): Sales and Purchases open that month's contracts in the Contracts module.
test('the contracts widget opens the month\'s contracts of that type', async ({ page }) => {
  await backend.as(BOARD);
  backend.seed({ id: '21-S-TT-2026', companyName: 'Sales Client Ltd' });
  backend.seed({ id: '22-P-TT-2026', type: 'P', companyName: 'Purchase Supplier Ltd' });
  backend.seed({ id: '23-S-TT-2026', companyName: 'Last Month Client', createdAt: '2020-01-15T10:00:00Z' });
  await page.goto('/');
  await page.getByRole('region', { name: 'Contracts' }).getByRole('link', { name: /Sales/ }).click();
  await expect(page).toHaveURL(/\/contracts\/all\?month=\d{4}-\d{2}&type=S$/);
  await expect(page.getByText(/· Sales$/)).toBeVisible();
  await expect(page.getByText('Sales Client Ltd')).toBeVisible();
  await expect(page.getByText('Purchase Supplier Ltd')).toHaveCount(0);
  await expect(page.getByText('Last Month Client')).toHaveCount(0);
  await expect(page.getByText(/2 more contracts of this month from the old intranet/)).toBeVisible();
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page).toHaveURL(/\/contracts\/all$/);
  await expect(page.getByText('Last Month Client')).toBeVisible();
});

test.describe('on a tablet (6.12.2026)', () => {
  // iPad in landscape: seven narrow day columns and touch-sized buttons (44 px).
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });

  test('the title of an event keeps the width of its day column', async ({ page }) => {
    await backend.as(BOARD);
    await page.goto('/');
    const widget = calendar(page);
    await widget.getByRole('button', { name: 'Add event' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
    await dialog.getByLabel('Title').fill('PN KR Training');
    await dialog.getByLabel('From').fill('09:30');
    await dialog.getByLabel('To', { exact: true }).fill('11:00');
    await dialog.getByRole('button', { name: 'Add event' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(widget.getByText('09:30–11:00')).toBeVisible();
    // The title keeps the card's width: "Training" is not broken in the middle of the word.
    const lines = await widget.getByText('PN KR Training').evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    });
    expect(lines).toBeLessThanOrEqual(2);
    const details = await widget.getByRole('button', { name: 'Details of PN KR Training' }).boundingBox();
    expect(details?.height ?? 0).toBeGreaterThanOrEqual(30);
  });
});

test('@phone a long place of an event does not push the page sideways on a phone (6.12.2026)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const widget = calendar(page);
  await widget.getByRole('button', { name: 'Add event' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
  await dialog.getByLabel('Title').fill('Team training');
  await dialog.getByLabel('From').fill('08:30');
  await dialog.getByLabel('To', { exact: true }).fill('10:00');
  const place = 'Shopping Centre New World, Long Street 20, 00-001 Sample Town, Poland';
  await page.route('https://photon.komoot.io/api/**', (route) =>
    route.fulfill({ json: { features: [{ properties: { name: 'Shopping Centre New World', street: 'Long Street', housenumber: '20', postcode: '00-001', city: 'Sample Town', country: 'Poland' } }] } }));
  await dialog.getByLabel('Place (optional)').fill('Shopping');
  await dialog.getByRole('option', { name: place }).click();
  await dialog.getByRole('button', { name: 'Add event' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(widget.getByRole('link', { name: /Shopping Centre/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // The place stays inside the card.
  const card = await widget.getByText('Team training').locator('xpath=ancestor::li[1]').boundingBox();
  const link = await widget.getByRole('link', { name: /Shopping Centre/ }).boundingBox();
  if (!card || !link) throw new Error('The event is not on the screen.');
  expect(link.x + link.width).toBeLessThanOrEqual(card.x + card.width + 1);
});
