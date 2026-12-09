import { expect, test, type Page, type Route } from '@playwright/test';
import { BOARD, startBackend, type TestPerson } from './backend';

// Leave without approval (9.12.2026, owner's request): the CEO's own leave is approved at once, without a request to
// anyone. Administrators tick it in Leave → Employees; the person sees that their leave needs no approval.

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const balance = { year: 2026, carriedOver: 0, allowance: 26, used: 0, pending: 0, available: 26, limited: {} };
const ceo = { id: 'ceo', name: 'Cid Chief', email: 'cid.chief@example.com' };
const hr = { id: 'hr', name: 'Hana Hr', email: 'hana.hr@example.com' };
const CEO: TestPerson = { email: ceo.email, name: ceo.name, role: 'user', apps: ['leave'] };
const LEAVE_ADMIN: TestPerson = { email: hr.email, name: hr.name, role: 'user', apps: ['leave', 'leave-admin'] };

async function leaveApi(page: Page, opts: { noApproval: boolean; sent?: unknown[] }) {
  await page.route('**/api/leave**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/leave' && method === 'GET') {
      return json(route, { year: 2026, today: '2026-12-09', balance, requests: [], approvals: [], isApprover: false, managesLeave: false, noApproval: opts.noApproval, people: [] });
    }
    if (url.pathname === '/api/leave' && method === 'POST') {
      const body = route.request().postDataJSON();
      opts.sent?.push(body);
      const status = opts.noApproval ? 'approved' : 'pending';
      return json(route, {
        request: {
          id: 'r1', person: ceo, type: body.type, start: body.start, end: body.end, halfDay: false, days: 3, status, note: null,
          createdAt: '2026-12-09T11:00:00Z', enteredBy: null, decidedBy: status === 'approved' ? ceo : null, decidedAt: null, decisionNote: null,
        },
      }, 201);
    }
    if (url.pathname === '/api/leave/employees' && method === 'GET') {
      return json(route, {
        year: 2026,
        employees: [ceo, hr].map((p) => ({
          person: p, isAdmin: false, managesLeave: p === hr, configured: true, settings: { managerId: null, annualDays: 26, startYear: 2026, carriedOver: 0 },
          manager: null, balance, approvesTrips: false, noApproval: false,
        })),
      });
    }
    if (url.pathname === '/api/leave/employees' && method === 'PUT') {
      opts.sent?.push(route.request().postDataJSON());
      return json(route, { ok: true });
    }
    return route.fallback();
  });
}

test('@phone the leave of someone without approval is saved approved, not sent for a decision', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: unknown[] = [];
  await leaveApi(page, { noApproval: true, sent });
  await backend.as(CEO);
  await page.goto('/leave');
  await expect(page.getByText('Your leave needs no approval')).toBeVisible();
  await page.locator('#leave-start').fill('2026-12-14');
  await page.locator('#leave-end').fill('2026-12-16');
  await page.getByRole('button', { name: 'Enter leave' }).click();
  await expect(page.getByText('Leave saved')).toBeVisible();
  await expect(page.getByText('Request sent')).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test('everyone else still sends a request to the manager', async ({ page }) => {
  const backend = await startBackend(page);
  await leaveApi(page, { noApproval: false });
  await backend.as(CEO);
  await page.goto('/leave');
  await page.locator('#leave-start').fill('2026-12-14');
  await page.locator('#leave-end').fill('2026-12-16');
  await expect(page.getByText('Your leave needs no approval')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Request sent')).toBeVisible();
});

test('an administrator gives leave without approval in Leave → Employees', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: Record<string, unknown>[] = [];
  await leaveApi(page, { noApproval: false, sent: sent as unknown[] });
  await backend.as(BOARD);
  await page.goto('/leave/employees');
  // The CEO's card is the first one.
  await expect(page.getByRole('heading', { name: ceo.name })).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).first().click();
  const box = page.getByRole('checkbox', { name: /Leave without approval/ });
  await expect(box).toBeEnabled();
  await box.check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ userId: 'ceo', noApproval: true });
});

test('Leave administration sees leave without approval but cannot change it', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: Record<string, unknown>[] = [];
  await leaveApi(page, { noApproval: false, sent: sent as unknown[] });
  await backend.as(LEAVE_ADMIN);
  await page.goto('/leave/employees');
  // The CEO's card is the first one.
  await expect(page.getByRole('heading', { name: ceo.name })).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).first().click();
  await expect(page.getByRole('checkbox', { name: /Leave without approval/ })).toBeDisabled();
  await expect(page.getByText('Only administrators change it.')).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).not.toHaveProperty('noApproval');
});

// Remote work (9.12.2026, owner's request): asked for like leave, from the same form, and shown as remote work (not
// "Absent") in the Leave calendar, also to people who do not see the type of others' leave.
test('@phone an employee asks for remote work, and the calendar shows it as remote work, not as an absence', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: Record<string, unknown>[] = [];
  await leaveApi(page, { noApproval: false, sent: sent as unknown[] });
  await page.route('**/api/leave/calendar**', (route) =>
    json(route, {
      month: '2026-12',
      today: '2026-12-09',
      people: [ceo, hr],
      entries: [
        { personId: 'hr', start: '2026-12-14', end: '2026-12-15', halfDay: false, status: 'approved', type: 'remote_work' },
        { personId: 'ceo', start: '2026-12-21', end: '2026-12-23', halfDay: false, status: 'approved', type: null },
      ],
      holidays: ['2026-12-24', '2026-12-25', '2026-12-26'],
    }),
  );
  await backend.as(CEO);
  await page.goto('/leave');
  await page.locator('#leave-type').selectOption('remote_work');
  await page.locator('#leave-start').fill('2026-12-14');
  await page.locator('#leave-end').fill('2026-12-15');
  await expect(page.getByText('2 days of remote work')).toBeVisible();
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Request sent')).toBeVisible();
  expect(sent[0]).toMatchObject({ type: 'remote_work', start: '2026-12-14', end: '2026-12-15' });

  await page.goto('/leave/calendar');
  await expect(page.getByText('Remote work', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/14 Dec 2026 – 15 Dec 2026 · Remote work/)).toBeVisible();
  await expect(page.getByText(/21 Dec 2026 – 23 Dec 2026 · Absent/)).toBeVisible();
});
