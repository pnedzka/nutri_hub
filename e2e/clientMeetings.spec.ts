/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { dayOf, shiftDay, warsawTime } from '../shared/dashboard';
import { workingDays } from '../shared/leave';
import type { ClientMeeting } from '../shared/clientMeetings';
import { BOARD, TRADER, TRADER_TWO, startBackend, userId, type Backend } from './backend';

// Meetings with clients and "My results" (Paweł 30.12.2026). Every name and number is made up.

const TOM = { ...TRADER, department: 'Trade', apps: ['contracts', 'leave', 'calendar-events'] };
const TIA = { ...TRADER_TWO, department: 'Trade', apps: ['contracts', 'leave'] };
const tomorrow = shiftDay(dayOf(new Date()), 1);

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const person = (p: typeof TOM) => ({ id: userId(p), name: p.name });
const seed = (extra: Partial<ClientMeeting> = {}): ClientMeeting => {
  const meeting: ClientMeeting = {
    id: '00000000-0000-4000-9000-0000000000aa', client: 'Example Foods Ltd', clientPeople: 'Jane Doe, buyer', mode: 'in_person', place: 'Vienna, Ring 1',
    startsAt: warsawTime(tomorrow, '10:00'), endsAt: warsawTime(tomorrow, '11:00'), note: null, traders: [person(TIA)], createdBy: userId(TIA), heldAt: null, addedLater: false, ...extra,
  };
  backend.clientMeetings.meetings.push(meeting);
  return meeting;
};
const results = (page: Page) => page.getByRole('region', { name: 'My results' });
async function fill(page: Page, client: string, from = '10:00', to = '11:00') {
  const dialog = page.getByRole('dialog', { name: 'Add a client meeting' });
  await dialog.getByLabel('Client', { exact: true }).fill(client);
  await dialog.getByLabel('Participants on the client’s side').fill('Jane Doe, buyer');
  await dialog.getByLabel('Place').fill('Vienna, Ring 1');
  await dialog.getByLabel('Day').fill(tomorrow);
  await dialog.getByLabel('From').fill(from);
  await dialog.getByLabel('To', { exact: true }).fill(to);
  return dialog;
}

test('@phone a trader sees the result, adds a meeting with a colleague and finds it in the calendar', async ({ page }) => {
  await backend.as(TOM);
  await page.goto('/');
  const widget = results(page);
  await expect(widget.getByText('The Financial Department has not counted all the costs of your transactions yet.')).toBeVisible();
  await expect(widget.getByText('Margins from Financial Department as of')).toBeVisible();
  await expect(widget.getByText('2 Nov 2026 – 1 Dec 2026')).toBeVisible();
  await expect(widget.getByText('Calls are counted after the month is closed.')).toBeVisible();
  await expect(widget.getByText('25% of break-even')).toBeVisible();
  await expect(widget.getByText('Including 400 EUR from purchases (20% of their margin).')).toBeVisible();
  await expect(widget.getByText('threshold 11, met')).toBeVisible();

  await widget.getByRole('button', { name: 'Add client meeting' }).click();
  // The place and the client's participants are required: the browser stops the form.
  const dialog = page.getByRole('dialog', { name: 'Add a client meeting' });
  await dialog.getByLabel('Client', { exact: true }).fill('Example Foods Ltd');
  await dialog.getByRole('button', { name: 'Add meeting' }).click();
  await expect(dialog).toBeVisible();
  expect(backend.clientMeetings.meetings).toHaveLength(0);
  await fill(page, 'Example Foods Ltd');
  await dialog.getByText('Tia Trade').click();
  await expect(dialog.getByText('No clashes found.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add meeting' }).click();
  await expect(dialog).toHaveCount(0);
  expect(backend.clientMeetings.meetings[0].traders.map((t) => t.name)).toEqual(['Tom Trader', 'Tia Trade']);
  await expect(widget.getByText('Coming up')).toBeVisible();
  // Tomorrow's meeting cannot be marked yet.
  await expect(widget.getByRole('checkbox')).toHaveCount(0);

  await page.goto('/calendar');
  if (tomorrow.slice(0, 7) !== dayOf(new Date()).slice(0, 7)) await page.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('button', { name: /Details of Example Foods Ltd/ }).filter({ visible: true }).first().click();
  const details = page.getByRole('dialog', { name: 'Example Foods Ltd' });
  await expect(details.getByText('Jane Doe, buyer')).toBeVisible();
  await expect(details.getByText('Tom Trader, Tia Trade')).toBeVisible();
});

test('@phone a meeting a colleague has already added cannot be added again', async ({ page }) => {
  seed();
  await backend.as(TOM);
  await page.goto('/');
  await results(page).getByRole('button', { name: 'Add client meeting' }).click();
  const dialog = await fill(page, 'EXAMPLE Foods', '10:30', '11:30');
  await expect(dialog.getByRole('alert')).toContainText('Tia Trade already has a meeting with this client');
  await expect(dialog.getByRole('button', { name: 'Add meeting' })).toBeDisabled();
  // Another hour is free again.
  await dialog.getByLabel('From').fill('12:00');
  await dialog.getByLabel('To', { exact: true }).fill('13:00');
  await expect(dialog.getByRole('button', { name: 'Add meeting' })).toBeEnabled();
});

test('a trader who is busy then cannot be added', async ({ page }) => {
  seed();
  await backend.as(TOM);
  await page.goto('/');
  await results(page).getByRole('button', { name: 'Add client meeting' }).click();
  const dialog = await fill(page, 'Sample Nutrition');
  await expect(dialog.getByText('No clashes found.')).toBeVisible();
  await dialog.getByText('Tia Trade').click();
  await expect(dialog.getByRole('alert')).toContainText('Tia Trade already has a meeting with a client at this time');
  await expect(dialog.getByRole('button', { name: 'Add meeting' })).toBeDisabled();
});

test('@phone "It took place" counts the meeting, and can be taken back', async ({ page }) => {
  seed({ startsAt: new Date(Date.now() - 3_600_000).toISOString(), endsAt: new Date(Date.now() - 60_000).toISOString(), traders: [person(TOM)], createdBy: userId(TOM) });
  await backend.as(TOM);
  await page.goto('/');
  const widget = results(page);
  await expect(widget.getByText('0 in person, 0 video that took place')).toBeVisible();
  await widget.getByLabel('It took place: Example Foods Ltd').click();
  await expect(widget.getByText('1 in person, 0 video that took place')).toBeVisible();
  await expect(widget.getByText('threshold 1 or 3 video, met').or(widget.getByText(/threshold .*, met/).last())).toBeVisible();
  // Once marked, it does not change until the mark is taken off.
  await widget.getByRole('button', { name: 'Details of the meeting with Example Foods Ltd' }).click();
  const details = page.getByRole('dialog', { name: 'Example Foods Ltd' });
  await expect(details.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await details.getByLabel('It took place').click();
  await expect(details.getByRole('button', { name: 'Edit' })).toBeVisible();
  await details.getByRole('button', { name: 'Close' }).last().click();
  await expect(widget.getByText('0 in person, 0 video that took place')).toBeVisible();
});

test('a company event and leave warn about a meeting with a client', async ({ page }) => {
  // Leave counts working days only, so the day must not be a weekend or a public holiday (1 January).
  let workday = tomorrow;
  while (workingDays(workday, workday) === 0) workday = shiftDay(workday, 1);
  seed({ traders: [person(TOM)], createdBy: userId(TOM), startsAt: warsawTime(workday, '10:00'), endsAt: warsawTime(workday, '11:00') });
  await backend.as(TOM);
  await page.goto('/');
  await page.getByRole('region', { name: 'Calendar' }).getByRole('button', { name: 'Add event' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add an event to the company calendar' });
  await dialog.getByLabel('Title').fill('Team meeting');
  await dialog.getByLabel('Day', { exact: true }).fill(workday);
  await dialog.getByLabel('Last day').fill(workday);
  await expect(dialog.getByText('Tom Trader: Meeting with a client')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Add anyway' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const balance = { year: 2026, carriedOver: 0, allowance: 26, used: 0, pending: 0, available: 26, limited: {} };
  await page.route('**/api/leave**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ year: 2026, today: dayOf(new Date()), balance, requests: [], approvals: [], isApprover: false, managesLeave: false, noApproval: false, people: [], colleagues: [], autoReplyAvailable: false }) }));
  await page.goto('/leave');
  await page.getByLabel('First day').fill(workday);
  await expect(page.getByText('Tom Trader: Meeting with a client')).toBeVisible();
  // Remote work clashes with nothing.
  await page.getByLabel('Type').selectOption('remote_work');
  await expect(page.getByText('Tom Trader: Meeting with a client')).toHaveCount(0);
});

test('@phone the page My results has the whole quarter; the calendar has the colour of client meetings', async ({ page }) => {
  seed({ traders: [person(TOM)], createdBy: userId(TOM) });
  await backend.as(TOM);
  await page.goto('/');
  await results(page).getByRole('link', { name: 'All my results' }).click();
  await expect(page.getByRole('heading', { name: 'My results' })).toBeVisible();
  for (const name of ['Result of the quarter', 'Needs your attention', 'Meetings with clients', 'Calls', 'Result by month', 'Sales by month', 'Customer inquiries', 'Clients']) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByText('2 of 3')).toBeVisible();
  await expect(page.getByText('Counted after the month is closed', { exact: true })).toBeVisible();
  // Nothing about colleagues.
  await expect(page.getByText('Alice Alpha')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('someone outside Trade has no My results; the board opens a trader’s page without changing anything', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(results(page)).toHaveCount(0);
  await page.goto('/results?trader=2');
  await expect(page.getByRole('heading', { name: 'Results of Bob Beta' })).toBeVisible();
  await expect(page.getByText('This is what the trader sees. Nothing can be changed here.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add client meeting' })).toHaveCount(0);
});
