/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend, type TestPerson } from './backend';
import { LENA } from './recruitmentBackend';

// The widget "Recruitment" on the home page (Paweł 31.12.2026): what waits for a move. Made-up people.

let backend: Backend;
const RECRUITER: TestPerson = { email: 'rita.recruiter@example.com', name: 'Rita Recruiter', role: 'user', apps: ['recruitment'] };
const JAN = '00000000-0000-4000-8000-00000000c001';
const widgetOf = (page: Page) => page.getByRole('region', { name: 'Recruitment', exact: true });

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

function busy() {
  const [jan, second] = backend.recruitment.candidates;
  second.fullName = 'Anna Przykładowa-Bardzodługonazwiskowa';
  const start = new Date(Date.now() + 2 * 86_400_000);
  jan.interviews = [{ id: '00000000-0000-4000-8000-0000000a0001', startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3_600_000).toISOString(), mode: 'online', officeId: null, place: null, meetingUrl: null, status: 'scheduled', createdBy: null, inCalendar: false, people: [{ id: LENA, name: 'Lena Lublin', response: null, rating: null, note: null, ratedAt: null }], candidateAnswer: 'confirmed', candidateNote: null, candidateAnsweredAt: null }];
  backend.recruitment.waiting = [
    { kind: 'step', candidateId: JAN, name: 'Ewa Wzorcowa', days: 6 },
    { kind: 'reply', candidateId: second.id, name: second.fullName, days: 3 },
    { kind: 'rate', candidateId: JAN, name: 'Piotr Demo', days: 1, people: ['Lena Lublin'] },
    ...[1, 2, 3].map((n) => ({ kind: 'reply' as const, candidateId: JAN, name: `Osoba ${n}`, days: 0 })),
  ];
}

test('a recruiter sees what waits and goes straight to it', async ({ page }) => {
  busy();
  await backend.as(RECRUITER);
  await page.goto('/');
  const widget = widgetOf(page);
  await expect(widget.getByRole('link', { name: /To rate\s*2/ })).toHaveAttribute('href', '/recruitment?rating=none');
  const waiting = widget.getByRole('list', { name: 'Needs attention' }).getByRole('listitem');
  await expect(waiting).toHaveCount(5);
  await expect(waiting.nth(0)).toContainText('Ewa Wzorcowa');
  await expect(waiting.nth(1)).toContainText('3 working days');
  await expect(waiting.nth(2)).toContainText('Interview not rated by Lena Lublin');
  await widget.getByRole('button', { name: 'Show all 6' }).click();
  await expect(waiting).toHaveCount(6);
  // The number narrows the list to its people, and back.
  const replies = widget.getByRole('button', { name: /Waiting for reply\s*4/ });
  await replies.click();
  await expect(waiting).toHaveCount(4);
  await expect(widget.getByText('Ewa Wzorcowa')).toHaveCount(0);
  await replies.click();
  await expect(waiting).toHaveCount(6);
  await expect(widget.getByRole('list', { name: 'Next interviews' })).toContainText('Junior Trader · Online · confirmed');
  await widget.getByRole('list', { name: 'Positions' }).getByRole('link', { name: /Junior Trader/ }).click();
  await expect(page).toHaveURL(/\/recruitment\?.*position=00000000-0000-4000-8000-00000000f001/);
  await expect(page).toHaveURL(/rating=none/);
  await expect(page.locator(`a[href="/recruitment/${JAN}"]`)).toBeVisible();
  await expect(page.getByText('Anna Przykładowa', { exact: false })).toHaveCount(0);
});

test('when nobody waits, the numbers and the positions stay', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  const widget = widgetOf(page);
  await expect(widget.getByText('No candidate is waiting for an answer or a next step.')).toBeVisible();
  await expect(widget.getByRole('list', { name: 'Needs attention' })).toHaveCount(0);
  await expect(widget.getByRole('button')).toHaveCount(0);
  await expect(widget.getByRole('list', { name: 'Positions' }).getByRole('listitem')).toHaveCount(2);
});

test('others do not have the widget and do not ask for its data', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => r.url().includes('view=overview') && asked.push(r.url()));
  await backend.as({ ...TRADER, apps: ['news', 'leave', 'contracts'] });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(widgetOf(page)).toHaveCount(0);
  expect(asked).toEqual([]);
});

test('the widget fits a phone @phone', async ({ page, hasTouch }) => {
  busy();
  await backend.as(RECRUITER);
  await page.goto('/');
  await expect(widgetOf(page).getByRole('list', { name: 'Needs attention' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // Fingers need 44 px; with a mouse the link in the title row is lower.
  if (hasTouch) for (const row of await widgetOf(page).getByRole('link').all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
