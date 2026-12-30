/// <reference lib="dom" />
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  allowedActions,
  cleanComplaint,
  cleanDetails,
  cleanStatusChange,
  complaintNumber,
  contractPath,
  maySee,
  nextStatuses,
  type Complaint,
  type ComplaintEvent,
  type Viewer,
} from '../shared/complaintsApi.ts';
import type { ComplaintMail } from '../shared/complaintMails.ts';
import { startBackend, type Backend, type TestPerson } from './backend';

// Complaints: the screens typed and clicked in a real browser. The complaints API is an in-memory stand-in that checks
// every request with the server's own rules (cleanComplaint, allowedActions, nextStatuses), so a screen that sends what
// the server would refuse fails here. All names and numbers are made up.

const TRADER: TestPerson = { email: 'tom.trader@example.com', name: 'Tom Trader', role: 'user', apps: ['complaints'] };
const OTHER: TestPerson = { email: 'tia.trade@example.com', name: 'Tia Trade', role: 'user', apps: ['complaints'] };
const HANDLER: TestPerson = { email: 'ada.admin@example.com', name: 'Ada Admin', role: 'user', apps: ['complaints', 'complaints-admin'] };

const CONTRACTS: Record<string, { companyName: string; products: string; owner: TestPerson }> = {
  '64-S-TT-2026': { companyName: 'Acme Foods GmbH', products: 'Whey protein concentrate 80%', owner: TRADER },
  '100-P-TT-2026': { companyName: 'Supplier Ltd', products: 'Whey protein concentrate 80%', owner: OTHER },
};

interface Stub {
  complaints: Map<string, Complaint>;
  posts: Record<string, unknown>[];
  mails: Map<string, ComplaintMail[]>;
  seed(patch: Partial<Complaint>): Complaint;
}

const now = () => new Date().toISOString();
const person = (p: TestPerson) => ({ email: p.email, name: p.name });

async function complaintsApi(page: Page, who: () => TestPerson): Promise<Stub> {
  const complaints = new Map<string, Complaint>();
  const posts: Record<string, unknown>[] = [];
  const mails = new Map<string, ComplaintMail[]>();
  let seq = 1;
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const viewer = (): Viewer => ({ email: who().email, isComplaintAdmin: who().apps.includes('complaints-admin') });
  const event = (action: string, patch: Partial<ComplaintEvent> = {}): ComplaintEvent => ({
    at: now(), actorEmail: who().email, actorName: who().name, action, fromStatus: null, toStatus: null, comment: null, ...patch,
  });
  const make = (patch: Partial<Complaint>): Complaint => ({
    id: complaintNumber(2026, seq++), status: 'open', type: 'quality', salesContractId: '64-S-TT-2026', purchaseContractId: '',
    clientName: 'Acme Foods GmbH', supplierName: '', productName: 'Whey protein concentrate 80%', handler: person(TRADER),
    createdAt: now(), updatedAt: now(), description: 'Lumps in two big bags.', trader: person(TRADER), purchaseOwner: null,
    createdBy: person(TRADER), outcome: null, settlement: null, resolutionNotes: '', resolvedAt: null, legacyId: null,
    batchNumber: '', quantityKg: null, clientResponseDue: null, supplierRef: '', supplierReportedOn: null,
    clientClaimed: null, clientAgreed: null, clientCurrency: 'EUR', supplierClaimed: null, supplierAccepted: null, supplierCurrency: 'EUR',
    files: [], events: [], ...patch,
  });
  const contractInfo = (id: string) => {
    const c = CONTRACTS[id];
    return c ? { id, type: (id.includes('-S-') ? 'S' : 'P') as 'S' | 'P', companyName: c.companyName, products: c.products, ownerName: c.owner.name, ownerEmail: c.owner.email, source: 'hub' as const, owner: person(c.owner) } : null;
  };

  await page.route((url) => url.pathname === '/api/people' && url.searchParams.get('resource') === 'complaints', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET') {
      switch (url.searchParams.get('view')) {
        case 'setup': return json(route, { me: { ...viewer(), name: who().name }, handlers: [TRADER, OTHER, HANDLER].map(person) });
        case 'contract': return json(route, { contract: contractInfo(url.searchParams.get('id') ?? '') });
        case 'list': {
          const scope = url.searchParams.get('scope');
          const items = [...complaints.values()].filter((c) => maySee(c, viewer()) && (scope !== 'mine' || [c.createdBy, c.handler, c.trader].some((p) => p?.email === who().email)) && (scope !== 'open' || !['closed', 'cancelled'].includes(c.status)));
          return json(route, { total: items.length, items });
        }
        case 'one': {
          const c = complaints.get(url.searchParams.get('id') ?? '');
          if (!c || !maySee(c, viewer())) return json(route, { error: 'This complaint does not concern you.' }, 403);
          return json(route, { complaint: c, mails: mails.get(c.id) ?? [], can: allowedActions(c, viewer()), next: nextStatuses(c, viewer()), links: { sales: contractPath(contractInfo(c.salesContractId), who()), purchase: contractPath(contractInfo(c.purchaseContractId), who()) } });
        }
        default: return json(route, { error: 'Unknown view' }, 400);
      }
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    posts.push(body);
    if (body.action === 'create') {
      const { complaint: input, problems } = cleanComplaint(body.complaint);
      if (problems.length) return json(route, { error: problems[0].message }, 400);
      const sales = contractInfo(input.salesContractId);
      if (!sales) return json(route, { error: 'No such sales contract.' }, 400);
      const purchase = contractInfo(input.purchaseContractId);
      const c = make({
        ...input, clientName: sales.companyName, supplierName: purchase?.companyName ?? '', trader: sales.owner, purchaseOwner: purchase?.owner ?? null,
        createdBy: person(who()), handler: person(who()), events: [event('created', { toStatus: 'open' })],
      });
      complaints.set(c.id, c);
      return json(route, { complaint: c });
    }
    const c = complaints.get(String(body.id));
    if (!c) return json(route, { error: 'No such complaint.' }, 404);
    const can = allowedActions(c, viewer());
    const refuse = () => json(route, { error: 'You cannot take this step on this complaint now.' }, 403);
    const touch = (e: ComplaintEvent) => {
      c.events = [...c.events, e];
      c.updatedAt = now();
      return json(route, { complaint: c });
    };
    switch (body.action) {
      case 'status': {
        if (!can.includes('status')) return refuse();
        const { change, problems } = cleanStatusChange(body);
        if (problems.length) return json(route, { error: problems[0].message }, 400);
        if (!nextStatuses(c, viewer()).includes(change.to)) return json(route, { error: 'This status cannot be chosen now.' }, 409);
        const from = c.status;
        Object.assign(c, { status: change.to, outcome: change.outcome ?? c.outcome, settlement: change.settlement ?? c.settlement, resolutionNotes: change.resolutionNotes || c.resolutionNotes });
        return touch(event('status', { fromStatus: from, toStatus: change.to, comment: change.comment || null }));
      }
      case 'cancel': {
        if (!can.includes('cancel')) return refuse();
        if (!String(body.comment ?? '').trim()) return json(route, { error: 'Write why the complaint is cancelled.' }, 400);
        const from = c.status;
        c.status = 'cancelled';
        return touch(event('cancelled', { fromStatus: from, toStatus: 'cancelled', comment: String(body.comment) }));
      }
      case 'details': {
        if (!can.includes('edit')) return refuse();
        const { details, problems } = cleanDetails(body.details);
        if (problems.length) return json(route, { error: problems[0].message }, 400);
        Object.assign(c, details);
        return touch(event('details'));
      }
      case 'assign': {
        if (!can.includes('assign')) return refuse();
        const p = [TRADER, OTHER, HANDLER].find((x) => x.email === body.email);
        if (!p) return json(route, { error: 'Choose a person with access to Complaints.' }, 400);
        c.handler = person(p);
        return touch(event('assigned', { comment: p.name }));
      }
      case 'comment': return touch(event('comment', { comment: String(body.comment) }));
      default: return json(route, { error: `Unknown action ${String(body.action)}` }, 400);
    }
  });

  return { complaints, posts, mails, seed: (patch) => { const c = make(patch); complaints.set(c.id, c); return c; } };
}

let backend: Backend;
let stub: Stub;
let me: TestPerson = TRADER;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  stub = await complaintsApi(page, () => me);
});

async function signInAs(person: TestPerson) {
  me = person;
  await backend.as(person);
}

test('a trader registers a complaint from the sales contract number', async ({ page }) => {
  await signInAs(TRADER);
  await page.goto('/complaints');
  await expect(page.getByText('No complaints concern you.')).toBeVisible();
  // A trader sees only their own complaints: no Open / All tabs.
  await expect(page.getByRole('link', { name: 'All complaints' })).toHaveCount(0);
  await page.getByRole('button', { name: 'New complaint' }).click();

  await page.getByLabel('Sales contract').fill('64-s-tt-2026');
  await expect(page.getByTestId('sales contract-info')).toContainText('Acme Foods GmbH');
  await page.getByLabel('Purchase contract (optional)').fill('100-P-TT-2026');
  await expect(page.getByTestId('purchase contract-info')).toContainText('Supplier Ltd');

  // The description is required.
  await page.getByRole('button', { name: 'Register complaint' }).click();
  await expect(page.getByText(/Describe/)).toBeVisible();
  expect(stub.posts).toHaveLength(0);

  await page.getByLabel('Type').selectOption('packaging');
  await page.getByLabel('Quantity concerned (kg)').fill('1250,5');
  await page.getByLabel('Description').fill('Two big bags arrived torn.');
  await page.getByRole('button', { name: 'Register complaint' }).click();

  await expect(page.getByRole('heading', { name: 'C-2026-001' })).toBeVisible();
  await expect(page.locator('dd').filter({ hasText: 'Supplier Ltd' })).toBeVisible();
  await expect(page.getByText('1 250.5 kg')).toBeVisible();
  await expect(page.getByText('Registered the complaint')).toBeVisible();
  const created = stub.complaints.get('C-2026-001');
  expect(created?.salesContractId).toBe('64-S-TT-2026');
  expect(created?.type).toBe('packaging');
});

test('the handler takes a complaint to the supplier and resolves it with an outcome', async ({ page }) => {
  const c = stub.seed({});
  await signInAs(HANDLER);
  await page.goto('/complaints/open');
  await page.getByRole('link', { name: /Acme Foods GmbH/ }).click();
  await expect(page.getByRole('heading', { name: c.id })).toBeVisible();

  await page.getByRole('group', { name: 'Move to' }).getByRole('button', { name: 'With supplier' }).click();
  await page.getByLabel('Comment (optional)').fill('Sent photos to the supplier.');
  await page.getByRole('button', { name: 'Save status' }).click();
  await expect(page.getByText('Sent photos to the supplier.')).toBeVisible();

  // Amounts are optional, typed with a comma.
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Claimed by the client').fill('1200,50');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('1 200.50 EUR')).toBeVisible();

  // "Resolved" needs the outcome and how it was settled.
  await page.getByRole('group', { name: 'Move to' }).getByRole('button', { name: 'Resolved' }).click();
  const save = page.getByRole('button', { name: 'Save status' });
  await expect(save).toBeDisabled();
  await page.getByLabel('Outcome').selectOption('accepted');
  await page.getByLabel('Settlement').selectOption('credit_note');
  await save.click();
  await expect(page.getByText('Accepted · Credit note')).toBeVisible();
  expect(stub.complaints.get(c.id)?.status).toBe('resolved');

  // Administration hands it to someone else.
  await page.getByLabel('Handled by').selectOption(OTHER.email);
  await expect(page.getByText(`Assigned to ${OTHER.name}`)).toBeVisible();
});

test('the person who registered an open complaint cancels it with a reason, others do not see it', async ({ page }) => {
  const c = stub.seed({});
  stub.seed({ createdBy: person(OTHER), handler: person(OTHER), trader: person(OTHER), clientName: 'Somebody Else BV' });
  await signInAs(TRADER);
  await page.goto('/complaints');
  await expect(page.getByText('Somebody Else BV')).toHaveCount(0);
  await page.getByRole('link', { name: /Acme Foods GmbH/ }).click();

  await page.getByRole('button', { name: 'Cancel the complaint' }).click();
  const confirm = page.getByRole('button', { name: 'Cancel the complaint' });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/Why is it cancelled/).fill('Registered twice.');
  await confirm.click();
  await expect(page.getByText('Registered twice.')).toBeVisible();
  expect(stub.complaints.get(c.id)?.status).toBe('cancelled');
});

test('the handler starts on the open complaints, their own are one tab further', async ({ page }) => {
  await signInAs(HANDLER);
  await page.goto('/complaints');
  await expect(page.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: 'My complaints' }).click();
  await expect(page).toHaveURL(/\/complaints\/mine$/);
  await expect(page.getByRole('link', { name: 'My complaints' })).toHaveAttribute('aria-current', 'page');
});

// Review of the views, 23.12.2026 (B10): a missed "Answer the client by" looked like any other date.
test('a missed date to answer the client is marked overdue in the complaint and in the list, until it is resolved', async ({ page }) => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('sv-SE');
  const late = stub.seed({ clientName: 'Late Foods', clientResponseDue: day(-2) });
  stub.seed({ clientName: 'Today Foods', clientResponseDue: day(0) });
  stub.seed({ clientName: 'Settled Foods', clientResponseDue: day(-9), status: 'resolved' });
  await signInAs(HANDLER);
  await page.goto('/complaints/all');
  await expect(page.getByRole('link', { name: /Late Foods/ })).toContainText('Answer overdue');
  await expect(page.getByRole('link', { name: /Today Foods/ })).not.toContainText('overdue');
  await expect(page.getByRole('link', { name: /Settled Foods/ })).not.toContainText('overdue');
  await page.goto(`/complaints/${late.id}`);
  await expect(page.locator('dd').filter({ hasText: 'Overdue' })).toBeVisible();
});

// Review of the views, 23.12.2026 (B11): the contract number was plain text; now it opens the contract, for people who may see it.
test('the contract numbers of a complaint open the contracts this person may see', async ({ page }) => {
  const c = stub.seed({ purchaseContractId: '100-P-TT-2026' });
  await signInAs({ ...TRADER, apps: ['complaints', 'contracts'] });
  await page.goto(`/complaints/${c.id}`);
  await expect(page.getByRole('link', { name: '64-S-TT-2026' })).toHaveAttribute('href', '/contracts/64-S-TT-2026');
  await expect(page.locator('dd').filter({ hasText: '100-P-TT-2026' })).toBeVisible();
  await expect(page.getByRole('link', { name: '100-P-TT-2026' })).toHaveCount(0);

  await signInAs(TRADER); // without Contracts
  await page.goto(`/complaints/${c.id}`);
  await expect(page.locator('dd').filter({ hasText: '64-S-TT-2026' })).toBeVisible();
  await expect(page.getByRole('link', { name: '64-S-TT-2026' })).toHaveCount(0);
});

// 30.12.2026 (Paweł): the path of a complaint in tiles, like the approval path of a contract.
test('the complaint path shows whom it waits for, since when, a missed answer to the client, and moves with the status', async ({ page }) => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const c = stub.seed({
    status: 'with_supplier', supplierName: 'Supplier Ltd', handler: person(HANDLER), createdAt: day(-9), clientResponseDue: day(-2).slice(0, 10),
    events: [
      { at: day(-9), actorEmail: TRADER.email, actorName: TRADER.name, action: 'created', fromStatus: null, toStatus: 'open', comment: null },
      { at: day(-4), actorEmail: HANDLER.email, actorName: HANDLER.name, action: 'status', fromStatus: 'open', toStatus: 'with_supplier', comment: null },
    ],
  });
  await signInAs(HANDLER);
  await page.goto(`/complaints/${c.id}`);
  const steps = page.getByRole('list', { name: 'Complaint path' }).getByRole('listitem');
  await expect(steps).toHaveCount(5);
  await expect(steps.nth(0)).toContainText('Done');
  await expect(steps.nth(0)).toContainText(TRADER.name);
  await expect(steps.nth(0)).toContainText('Registered');
  await expect(steps.nth(1)).toContainText('Skipped');
  const current = page.getByRole('list', { name: 'Complaint path' }).locator('[aria-current="step"]');
  await expect(current).toContainText('Supplier Ltd');
  await expect(current).toContainText('(4 days)');
  await expect(current).toContainText('(overdue)');

  await page.getByRole('group', { name: 'Move to' }).getByRole('button', { name: 'Investigating' }).click();
  await page.getByRole('button', { name: 'Save status' }).click();
  await expect(current).toContainText('Investigating');
  await expect(current).toContainText(HANDLER.name);
  await expect(steps.nth(2)).toContainText('Done');
});

// 30.12.2026 (Paweł): e-mails with the number of the complaint go to its card.
test('the card shows the e-mails about it, what they filled in, and takes a differing value or status only on a click', async ({ page }) => {
  const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const c = stub.seed({
    handler: person(HANDLER), createdAt: at(-72), quantityKg: 500, batchNumber: 'LOT-1',
    events: [
      { at: at(-72), actorEmail: TRADER.email, actorName: TRADER.name, action: 'created', fromStatus: null, toStatus: 'open', comment: null },
      { at: at(-2), actorEmail: '', actorName: 'AI', action: 'mail', fromStatus: null, toStatus: null, comment: 'batchNumber' },
    ],
  });
  stub.mails.set(c.id, [
    { id: 2, party: 'client', matchedBy: 'number', fromName: '', subject: `Re: ${c.id}`, sentAt: at(-2), attachments: ['photo.jpeg'], summary: 'The client accepts the replacement of 400 kg.', found: { quantityKg: 400, batchNumber: 'LOT-1' }, filled: ['batchNumber'], suggestedStatus: 'resolved' },
    { id: 1, party: 'us', matchedBy: 'number', fromName: TRADER.name, subject: c.id, sentAt: at(-20), attachments: [], summary: 'We offered to replace the goods.', found: {}, filled: [], suggestedStatus: null },
  ]);

  // Who only follows the complaint reads the e-mails, without the button.
  await signInAs(TRADER);
  await page.goto(`/complaints/${c.id}`);
  await expect(page.getByText('The client accepts the replacement of 400 kg.')).toBeVisible();
  await expect(page.getByText('Filled in: Batch number')).toBeVisible();
  await expect(page.getByText('Filled in from an e-mail: Batch number')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Use 400 kg/ })).toHaveCount(0);

  await signInAs(HANDLER);
  await page.goto(`/complaints/${c.id}`);
  await expect(page.getByText(/suggests Resolved/)).toBeVisible();
  await expect(page.getByText(/the e-mail says 400 kg, the card has 500 kg/)).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}.png`, fullPage: true });
  expect(stub.posts).toHaveLength(0);
  await page.getByRole('button', { name: /^Use 400 kg/ }).click();
  await expect(page.locator('dd').filter({ hasText: '400 kg' })).toBeVisible();
  await expect(page.getByText(/the e-mail says 400 kg/)).toHaveCount(0);
  expect(stub.complaints.get(c.id)).toMatchObject({ quantityKg: 400, batchNumber: 'LOT-1', status: 'open' });
});
