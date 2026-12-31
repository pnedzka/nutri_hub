import { expect, test, type Page, type Route } from '@playwright/test';
import { BOARD, startBackend, type TestPerson } from './backend';

// Leave without approval (9.12.2026, owner's request): the CEO's own leave is approved at once, without a request to
// anyone. Administrators tick it in Leave → Employees; the person sees that their leave needs no approval.

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const balance = { year: 2026, carriedOver: 0, allowance: 26, used: 0, pending: 0, available: 26, limited: {} };
const ceo = { id: 'ceo', name: 'Cid Chief', email: 'cid.chief@example.com' };
const hr = { id: 'hr', name: 'Hana Hr', email: 'hana.hr@example.com' };
const tom = { id: 'tom', name: 'Tom Trader', email: 'tom.trader@example.com' };
const CEO: TestPerson = { email: ceo.email, name: ceo.name, role: 'user', apps: ['leave'] };
const LEAVE_ADMIN: TestPerson = { email: hr.email, name: hr.name, role: 'user', apps: ['leave', 'leave-admin'] };

async function leaveApi(page: Page, opts: { noApproval: boolean; sent?: unknown[]; nextYear?: number }) {
  await page.route('**/api/leave**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/leave' && method === 'GET') {
      return json(route, { year: 2026, today: '2026-12-09', balance, requests: [], approvals: [], isApprover: false, managesLeave: false, noApproval: opts.noApproval, people: [], colleagues: [ceo, hr, tom], autoReplyAvailable: true });
    }
    if (url.pathname === '/api/leave' && method === 'POST') {
      const body = route.request().postDataJSON();
      opts.sent?.push(body);
      const status = opts.noApproval ? 'approved' : 'pending';
      return json(route, {
        request: {
          id: 'r1', person: ceo, type: body.type, start: body.start, end: body.end, halfDay: false, days: 3, status, note: null,
          createdAt: '2026-12-09T11:00:00Z', enteredBy: null, decidedBy: status === 'approved' ? ceo : null, decidedAt: null, decisionNote: null,
          delegate: body.delegateId ? tom : null, autoReply: Boolean(body.autoReply), autoReplyText: body.autoReplyText ?? null, autoReplyState: null,
        },
      }, 201);
    }
    if (url.pathname === '/api/leave/employees' && method === 'GET') {
      return json(route, {
        year: 2026,
        nextYear: opts.nextYear ?? null,
        employees: [ceo, hr].map((p) => ({
          person: p, isAdmin: false, managesLeave: p === hr, configured: true, settings: { managerId: null, annualDays: 26, startYear: 2026, carriedOver: 0 },
          manager: null, balance, approvesTrips: false, noApproval: false, nextAllowance: opts.nextYear ? 26 : null,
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
  await page.getByRole('dialog').getByRole('button', { name: 'Send without a colleague' }).click();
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
  await page.getByRole('dialog').getByRole('button', { name: 'Send without a colleague' }).click();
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

// Days for the next year (21.12.2026, owner's request): in December an administrator sets them ahead; the fields for
// moving people over from the old intranet are folded away, because changing the first year drops earlier years.
test('@phone in December an administrator sets the days for the next year', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: Record<string, unknown>[] = [];
  await leaveApi(page, { noApproval: false, sent: sent as unknown[], nextYear: 2027 });
  await backend.as(BOARD);
  await page.goto('/leave/employees');
  await page.getByRole('button', { name: 'Edit' }).first().click();
  await expect(page.getByLabel('First year in the app')).toBeHidden();
  await page.getByLabel('Days for 2027').fill('20');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ userId: 'ceo', annualDays: 26, allowance: 26, nextAllowance: 20, startYear: 2026 });
});

test('outside December there is no field for the next year, and the old intranet fields open on demand', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: Record<string, unknown>[] = [];
  await leaveApi(page, { noApproval: false, sent: sent as unknown[] });
  await backend.as(BOARD);
  await page.goto('/leave/employees');
  await page.getByRole('button', { name: 'Edit' }).first().click();
  await expect(page.getByLabel(/Days for 2027/)).toHaveCount(0);
  await page.getByText('Before the Intranet', { exact: true }).click();
  await expect(page.getByLabel('First year in the app')).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).not.toHaveProperty('nextAllowance');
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
  await expect(page.getByText(/14–15 Dec 2026 · Remote work/)).toBeVisible();
  await expect(page.getByText(/21–23 Dec 2026 · Absent/)).toBeVisible();
});

// Out of office (13.12.2026, owner's request): with the request the person chooses who takes over their e-mails, and an
// out-of-office reply (suggested with the colleague's address, editable) is set in the company mail once approved.
test('@phone an employee chooses a colleague for their e-mails and an out-of-office reply with the request', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: Record<string, unknown>[] = [];
  await leaveApi(page, { noApproval: false, sent: sent as unknown[] });
  await backend.as(CEO);
  await page.goto('/leave');
  await page.locator('#leave-start').fill('2026-12-14');
  await page.locator('#leave-end').fill('2026-12-16');
  await page.locator('#leave-delegate').selectOption({ label: tom.name });
  await expect(page.locator('#leave-auto-reply')).toBeChecked();
  const reply = page.locator('#leave-auto-reply-text');
  await expect(reply).toHaveValue(/16 grudnia 2026 włącznie/);
  await expect(reply).toHaveValue(new RegExp(tom.email.replace('.', '\\.')));
  await reply.fill('Back on Thursday. Write to Tom.');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Request sent')).toBeVisible();
  expect(sent[0]).toMatchObject({ delegateId: 'tom', autoReply: true, autoReplyText: 'Back on Thursday. Write to Tom.' });
});

test('no out-of-office reply when switched off, and none for remote work', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: Record<string, unknown>[] = [];
  await leaveApi(page, { noApproval: false, sent: sent as unknown[] });
  await backend.as(CEO);
  await page.goto('/leave');
  await page.locator('#leave-start').fill('2026-12-14');
  await page.locator('#leave-auto-reply').uncheck();
  await expect(page.locator('#leave-auto-reply-text')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send request' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send without a colleague' }).click();
  await expect(page.getByText('Request sent')).toBeVisible();
  expect(sent[0]).toMatchObject({ autoReply: false });
  expect(sent[0]).not.toHaveProperty('autoReplyText');

  await page.locator('#leave-type').selectOption('remote_work');
  await expect(page.locator('#leave-delegate')).toHaveCount(0);
  await expect(page.locator('#leave-auto-reply')).toHaveCount(0);
});

test('@phone without a colleague for the e-mails the form asks first, and "Choose a colleague" goes back to the list', async ({ page }) => {
  const backend = await startBackend(page);
  const sent: Record<string, unknown>[] = [];
  await leaveApi(page, { noApproval: false, sent: sent as unknown[] });
  await backend.as(CEO);
  await page.goto('/leave');
  await page.locator('#leave-start').fill('2026-12-14');
  await page.getByRole('button', { name: 'Send request' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Nobody will answer your e-mails?')).toBeVisible();
  await dialog.getByRole('button', { name: 'Choose a colleague' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(sent).toHaveLength(0);
  await expect(page.locator('#leave-delegate')).toBeFocused();

  await page.locator('#leave-delegate').selectOption({ label: tom.name });
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Request sent')).toBeVisible();
  expect(sent[0]).toMatchObject({ delegateId: 'tom' });
});

// 13.12.2026, owner's request: the Leave calendar shows who covers the e-mails of a person on leave.
test('@phone the Leave calendar shows who covers a person on leave', async ({ page }) => {
  const backend = await startBackend(page);
  await leaveApi(page, { noApproval: false });
  await page.route('**/api/leave/calendar**', (route) =>
    json(route, {
      month: '2026-12',
      today: '2026-12-09',
      people: [ceo, hr, tom],
      entries: [{ personId: 'hr', start: '2026-12-21', end: '2026-12-23', halfDay: false, status: 'approved', type: null, delegate: tom.name }],
      holidays: [],
    }),
  );
  await backend.as(CEO);
  await page.goto('/leave/calendar');
  await expect(page.getByText(`21–23 Dec 2026 · Absent · Covered by ${tom.name}`)).toBeVisible();
});

// 31.12.2026: the company mail refused the out-of-office reply; the person tries again from the request.
test('@phone a refused out-of-office reply can be set again', async ({ page }) => {
  const backend = await startBackend(page);
  await leaveApi(page, { noApproval: false });
  let state = 'failed';
  const sent: unknown[] = [];
  const request = () => ({
    id: 'r1', person: ceo, type: 'vacation', start: '2026-12-07', end: '2026-12-11', halfDay: false, days: 5, status: 'approved', note: null,
    createdAt: '2026-12-01T11:00:00Z', enteredBy: null, decidedBy: hr, decidedAt: null, decisionNote: null,
    delegate: null, autoReply: true, autoReplyText: 'Away', autoReplyState: state,
  });
  await page.route((url) => url.pathname === '/api/leave', (route) => {
    if (route.request().method() === 'PATCH') {
      sent.push(route.request().postDataJSON());
      state = 'set';
      return json(route, { request: request() });
    }
    return json(route, { year: 2026, today: '2026-12-09', balance, requests: [request()], approvals: [], isApprover: false, managesLeave: false, noApproval: false, people: [], colleagues: [ceo, hr, tom], autoReplyAvailable: true });
  });
  await backend.as(CEO);
  await page.goto('/leave');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Out-of-office reply set').first()).toBeVisible();
  expect(sent).toEqual([{ id: 'r1', action: 'retry_reply' }]);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});
