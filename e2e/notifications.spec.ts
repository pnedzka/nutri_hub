/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import type { NotificationItem } from '../shared/notifications';
import { TRADER, startBackend, type Backend } from './backend';

// The bell since 9.12.2026: "To do" (the number on the bell counts only these; quick answers; a tick or a swipe marks
// one done; done ones show "Done by …") and "Updates" (grouped by what they are about, read once the tab is shown).
// "Mark all as read" lives in the "⋯" menu of the Notifications page.

let backend: Backend;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const note = (patch: Partial<NotificationItem> & Pick<NotificationItem, 'id' | 'title'>): NotificationItem => ({
  module: 'contracts', kind: 'contracts.sign', body: null, link: '/contracts', created_at: ago(1), read_at: null,
  action: false, subject: null, resolved_at: null, resolved_by: null, ...patch,
});

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await backend.as(TRADER);
  backend.notifications.push(
    note({ id: 'n1', title: 'Contract S/2026/112 is signed: send it to the client', kind: 'contracts.sign.turn', action: true, subject: 'contract:S/2026/112', created_at: ago(50) }),
    note({ id: 'n2', title: 'Kacper invited you: Board meeting', module: 'calendar', kind: 'calendar.invited', action: true, subject: 'event:abc', link: '/calendar' }),
    note({ id: 'n3', title: 'Contract S/2026/109 waits for your correction', kind: 'contracts.return.turn', action: true, subject: 'contract:S/2026/109', resolved_at: ago(0.5), resolved_by: 'Ada Admin', read_at: ago(2), created_at: ago(3) }),
    note({ id: 'u1', title: 'Tracking added: S/2026/104', subject: 'contract:S/2026/104', created_at: ago(0.2) }),
    note({ id: 'u2', title: 'Client scan uploaded: S/2026/104', subject: 'contract:S/2026/104', created_at: ago(0.3) }),
    note({ id: 'u3', title: 'New post: Christmas party', module: 'news', kind: 'news.published', subject: null, created_at: ago(0.4), read_at: ago(0.1) }),
  );
});

const bell = (page: Page) => page.getByRole('button', { name: /^Notifications/ });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Notifications' });

test('the bell counts only to-dos; the panel opens on To do with done ones greyed', async ({ page }) => {
  await page.goto('/');
  await expect(bell(page)).toHaveAccessibleName('Notifications (2 to do)');
  await bell(page).click();
  await expect(panel(page).getByRole('tab', { name: /To do/ })).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page).getByTestId('todo')).toHaveCount(2);
  await expect(panel(page).getByTestId('todo').filter({ hasText: 'S/2026/112' })).toContainText('2 days');
  await expect(panel(page).getByTestId('done')).toContainText('Done by Ada Admin');
  await expect(panel(page).getByRole('tab', { name: /Updates/ })).toContainText('2 new');
});

test('a tick marks a to-do done and the count drops', async ({ page }) => {
  await page.goto('/');
  await bell(page).click();
  await panel(page).getByTestId('todo').filter({ hasText: 'S/2026/112' }).getByRole('button', { name: 'Mark as done' }).click();
  await expect(bell(page)).toHaveAccessibleName('Notifications (1 to do)');
  await expect(panel(page).getByTestId('done')).toHaveCount(2);
  expect(backend.notificationWrites.some((w) => w.filter.includes('id=eq.n1') && typeof w.body.resolved_at === 'string')).toBe(true);
});

test('an invitation is answered from the bell', async ({ page }) => {
  let answer: unknown = null;
  await page.route('**/api/people?resource=dashboard&widget=calendar', async (route) => {
    answer = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, guests: [] }) });
  });
  await page.goto('/');
  await bell(page).click();
  await panel(page).getByTestId('todo').filter({ hasText: 'Board meeting' }).getByRole('button', { name: 'Going', exact: true }).click();
  await expect.poll(() => answer).toEqual({ action: 'respond', id: 'abc', response: 'going' });
  await expect(bell(page)).toHaveAccessibleName('Notifications (1 to do)');
});

test('Updates are grouped by contract and read once shown', async ({ page }) => {
  await page.goto('/');
  await bell(page).click();
  await panel(page).getByRole('tab', { name: /Updates/ }).click();
  const updates = panel(page).getByTestId('update');
  await expect(updates).toHaveCount(2);
  await expect(updates.first()).toContainText('Tracking added: S/2026/104');
  await updates.first().getByRole('button', { name: /2 updates/ }).click();
  await expect(updates.first()).toContainText('Client scan uploaded');
  // Still marked new while the panel is open, but read in the database.
  await expect(updates.first().getByLabel('New')).toBeVisible();
  await expect.poll(() => backend.notifications.filter((n) => !n.action && !n.read_at).length).toBe(0);
});

test('only updates: a dot instead of a number; Mark all as read is in the page menu', async ({ page }) => {
  backend.notifications.splice(0, 3);
  await page.goto('/notifications');
  await expect(bell(page)).toHaveAccessibleName('Notifications (2 new)');
  await expect(page.getByTestId('bell-dot')).toBeVisible();
  await expect(page.getByRole('button', { name: /Mark all as read/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Mark all as read' }).click();
  await expect(bell(page)).toHaveAccessibleName('Notifications');
});

test('one new update is "1 new update" (review of the views, 23.12.2026)', async ({ page }) => {
  backend.notifications.splice(0, backend.notifications.length, note({ id: 'u1', title: 'Tracking added' }));
  await page.goto('/notifications');
  await expect(page.getByText(/1 new update\./)).toBeVisible();
});
