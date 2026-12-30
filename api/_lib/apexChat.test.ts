import { describe, expect, it } from 'vitest';
import { askAs, cleanContext, knowledgeOf, personNote, scopeFor, sourceOf, ticketCheckForChat, toolCall, TOOLS } from './apexChat';

const trader = { id: 't', email: 'tom@np.test', name: 'Tom', isAdmin: false, apps: ['apex-chat' as const] };
const admin = { ...trader, id: 'a', email: 'boss@np.test', isAdmin: true };
const TRADER_PERSON = { role: 'user' as const, apps: ['apex-chat', 'contracts', 'leave'] };
const ADMIN_PERSON = { role: 'admin' as const, apps: [] };

describe('the chat sees only what the asker may see', () => {
  it('a trader asks for their own portfolio, whatever the model puts in the tool call', () => {
    const scope = scopeFor(trader, null, TRADER_PERSON);
    expect(scope).toMatchObject({ email: 'tom@np.test', all: false, clients: false, mail: true });
    const call = toolCall('client_history', { companyId: 7, p_email: 'other@np.test', p_all: true }, scope);
    expect(call).toEqual({ fn: 'client_history', args: { p_email: 'tom@np.test', p_all: false, p_company_id: 7, p_months: 24 } });
    // Only administrators may name another trader's portfolio.
    expect(toolCall('my_clients', { trader: 'Ann' }, scope)).toMatchObject({ args: { p_trader: null, p_email: 'tom@np.test', p_all: false } });
    expect(toolCall('my_clients', { trader: 'Ann' }, scopeFor(admin, null, ADMIN_PERSON))).toMatchObject({ args: { p_trader: 'Ann', p_all: true } });
  });

  it('the mailbox is always the asker’s own, and not in "Ask as"', () => {
    expect(toolCall('my_mail', { query: 'acme', email: 'x@np.test' }, scopeFor(trader, null, TRADER_PERSON))).toEqual({ fn: 'my_mail', args: { p_email: 'tom@np.test', p_q: 'acme', p_days: 30 } });
    const asTrader = scopeFor(admin, askAs(admin, 'Tom@NP.test'), TRADER_PERSON);
    expect(asTrader).toMatchObject({ email: 'tom@np.test', all: false, clients: false, mail: false });
    expect(toolCall('my_mail', {}, asTrader)).toHaveProperty('error');
  });

  it('follows the Intranet permissions (Paweł 15.12.2026)', () => {
    // A trader: own portfolio, offers, BIDs, regulatory; never another trader's client in full.
    const t = knowledgeOf(TRADER_PERSON);
    expect(t).toMatchObject({ all: false, clients: false });
    expect(t.tools).toEqual(expect.arrayContaining(['my_clients', 'client_history', 'supplier_offers', 'apex_bids', 'product_regulatory']));
    // Administration with every contract and the archive: any one client, but no summaries across portfolios.
    const office = knowledgeOf({ role: 'user', apps: ['apex-chat', 'contracts', 'contracts-admin', 'contracts-archive'] });
    expect(office).toMatchObject({ all: false, clients: true });
    const scope = scopeFor({ ...trader, email: 'jo@np.test' }, null, { role: 'user', apps: ['contracts-admin', 'contracts-archive'] });
    expect(toolCall('client_history', { companyId: 3 }, scope)).toMatchObject({ args: { p_all: true } });
    expect(toolCall('product_buyers', { query: 'whey' }, scope)).toMatchObject({ args: { p_all: false } });
    expect(toolCall('my_clients', { trader: 'Ann' }, scope)).toMatchObject({ args: { p_all: false, p_trader: null } });
    // Logistics (View contracts) sees every contract and the whole archive (Paweł 16.12.2026): any one client too.
    expect(knowledgeOf({ role: 'user', apps: ['contracts-view'] }).clients).toBe(true);
    // Action-only permissions and no business permission: only the catalogue and the own mailbox.
    // (Sign packing lists still opens the Regulatory page, so it keeps that one.)
    expect(knowledgeOf({ role: 'user', apps: ['contracts-packing-sign'] }).tools.sort()).toEqual(['find_products', 'my_mail', 'product_regulatory']);
    expect(knowledgeOf({ role: 'user', apps: ['news', 'leave', 'create-users'] }).tools.sort()).toEqual(['find_products', 'my_mail']);
    const plain = scopeFor({ ...trader, email: 'n@np.test' }, null, { role: 'user', apps: ['news'] });
    expect(toolCall('supplier_offers', { query: 'whey' }, plain)).toHaveProperty('error');
    expect(toolCall('client_history', { companyId: 1 }, plain)).toHaveProperty('error');
    // Purchase Manager: offers and BIDs, regulatory; own (empty) portfolio.
    expect(knowledgeOf({ role: 'user', apps: ['purchase'] }).tools).toEqual(expect.arrayContaining(['supplier_offers', 'apex_bids', 'product_regulatory']));
    // The BID BUY board (15.12.2026): Purchase Manager and administrators, never traders.
    expect(knowledgeOf({ role: 'user', apps: ['purchase'] }).tools).toEqual(expect.arrayContaining(['bid_cards', 'bid_card', 'bid_board_stats']));
    expect(knowledgeOf({ role: 'user', apps: ['contracts'] }).tools).not.toContain('bid_cards');
    const buyer = scopeFor({ ...trader, email: 'mr@np.test' }, null, { role: 'user', apps: ['purchase'] });
    expect(toolCall('bid_cards', { column: 'sourcing', overdueOnly: true }, buyer)).toEqual({ fn: 'bid_cards', args: { p_q: null, p_stage: 'sourcing', p_overdue: true, p_limit: 40 } });
    expect(toolCall('bid_cards', { column: 'drop' }, buyer)).toMatchObject({ args: { p_stage: null, p_overdue: false } });
    expect(toolCall('bid_cards', { newest: true }, buyer)).toMatchObject({ args: { p_newest: true } });
    expect(toolCall('bid_card', {}, buyer)).toHaveProperty('error');
    expect(toolCall('bid_cards', {}, scopeFor({ ...trader, email: 't@np.test' }, null, { role: 'user', apps: ['contracts'] }))).toHaveProperty('error');
    // "Ask as" an administration person: their permissions, but never across portfolios.
    expect(scopeFor(admin, 'jo@np.test', { role: 'user', apps: ['contracts-admin', 'contracts-archive'] })).toMatchObject({ all: false, clients: true, mail: false });
    expect(knowledgeOf(null).tools).toEqual(['find_products', 'my_mail']);
  });

  it('only administrators ask as someone else', () => {
    expect(() => askAs(trader, 'ann@np.test')).toThrow(/administrators/);
    expect(askAs(trader, '')).toBeNull();
    expect(askAs(admin, 'boss@np.test')).toBeNull();
    expect(() => askAs(admin, 'not an e-mail')).toThrow();
  });

  it('every tool has a call, unknown ones and missing ids are errors', () => {
    for (const tool of TOOLS) expect(toolCall(tool.name, { query: 'whey', companyId: 1, ticket: 'BID-40722', id: '1-S-AA-2026' }, scopeFor(admin, null, ADMIN_PERSON))).toHaveProperty('fn');
    expect(toolCall('drop_tables', {}, scopeFor(admin, null, ADMIN_PERSON))).toHaveProperty('error');
    expect(toolCall('client_history', {}, scopeFor(admin, null, ADMIN_PERSON))).toHaveProperty('error');
  });

  it('names sources and keeps only a clean context', () => {
    expect(sourceOf('supplier_offers', { query: 'whey' })).toEqual({ label: 'Supplier offers', detail: 'whey' });
    expect(cleanContext({ label: ' Contract S-1 ', client: 5 })).toEqual({ label: 'Contract S-1', client: null, product: null });
    expect(cleanContext({})).toBeNull();
  });
});

describe('who owns a contact person (Paweł 21.12.2026)', () => {
  it('traders and owner lookup users ask by name or e-mail, scoped to the asker', () => {
    const scope = scopeFor(trader, null, TRADER_PERSON);
    expect(scope.tools).toContain('find_contacts');
    expect(toolCall('find_contacts', { query: 'jan@acme.test', p_all: true }, scope)).toEqual({ fn: 'find_contacts', args: { p_email: 'tom@np.test', p_all: false, p_q: 'jan@acme.test' } });
    expect(knowledgeOf({ role: 'user', apps: ['owner-lookup'] }).tools).toContain('find_contacts');
    expect(knowledgeOf({ role: 'user', apps: ['news'] }).tools).not.toContain('find_contacts');
  });

  it('links owner answers to HubSpot owner lookup only for people who may open it', () => {
    const withLookup = scopeFor(trader, null, { role: 'user', apps: ['contracts', 'owner-lookup'] });
    expect(withLookup.ownerLookup).toBe(true);
    expect(sourceOf('find_contacts', { query: 'Jan Nowak' }, withLookup)).toEqual({ label: 'Contact owners', detail: 'Jan Nowak', ownerLookup: 'Jan Nowak' });
    expect(sourceOf('find_companies', { query: 'Acme' }, withLookup)).toMatchObject({ ownerLookup: 'Acme' });
    expect(sourceOf('supplier_offers', { query: 'whey' }, withLookup)).not.toHaveProperty('ownerLookup');
    expect(sourceOf('find_contacts', { query: 'Jan' }, scopeFor(trader, null, TRADER_PERSON))).not.toHaveProperty('ownerLookup');
    expect(scopeFor(admin, null, ADMIN_PERSON).ownerLookup).toBe(true);
  });
});

describe('the regulatory check of a BID BUY ticket in bid_card (17.12.2026)', () => {
  it('gives the chat the details and the reading, or says nobody filled them in', () => {
    expect(ticketCheckForChat(null)).toEqual({ filledIn: false });
    expect(
      ticketCheckForChat({
        latinName: 'Pausinystalia yohimbe', plantPart: 'bark', standardisation: null, status: 'forbidden', summary: 'Banned in food in the EU.',
        askSupplier: [], matches: [], checkedAt: '2026-12-17T06:00:00Z', updatedBy: 'm@example.com', updatedAt: '2026-12-17T06:00:00Z',
      }),
    ).toEqual({
      latinName: 'Pausinystalia yohimbe', plantPart: 'bark', standardisation: null, status: 'forbidden', summary: 'Banned in food in the EU.',
      askSupplier: [], checkedAt: '2026-12-17T06:00:00Z', by: 'm@example.com',
    });
    expect(ticketCheckForChat({ latinName: 'X y', plantPart: null, standardisation: null, status: null, summary: null, askSupplier: [], matches: [], checkedAt: null, updatedBy: 'm', updatedAt: 'x' }).status).toBe('not checked');
  });
});

describe('sales history for administrators and readers of Sales performance (Paweł 29–30.12.2026)', () => {
  const TOOLS_OF_SALES = ['sales_stats', 'sales_cases', 'sales_case', 'sales_traders'];
  const boss = scopeFor(admin, null, ADMIN_PERSON);

  it('nobody else gets it, and never in "Ask as"', () => {
    expect(boss.tools).toEqual(expect.arrayContaining(TOOLS_OF_SALES));
    const everything = { role: 'user' as const, apps: ['contracts', 'contracts-admin', 'contracts-sign', 'contracts-view', 'contracts-archive', 'purchase', 'owner-lookup'] };
    for (const scope of [scopeFor(trader, null, everything), scopeFor(admin, 'tom@np.test', TRADER_PERSON), scopeFor(admin, 'kate@np.test', ADMIN_PERSON), scopeFor(trader, null, null)]) {
      for (const tool of TOOLS_OF_SALES) {
        expect(scope.tools).not.toContain(tool);
        expect(toolCall(tool, { id: '1-S-AA-2026', p_all: true }, scope)).toHaveProperty('error');
      }
    }
  });

  it('gives a reader of Sales performance the whole sales history, and their own portfolio in the rest (30.12.2026)', () => {
    const reader = scopeFor(trader, null, { role: 'user', apps: ['sales'] });
    expect(reader.all).toBe(false);
    expect(reader.tools).toEqual(expect.arrayContaining(TOOLS_OF_SALES));
    for (const tool of TOOLS_OF_SALES) expect(toolCall(tool, { id: '1-S-AA-2026' }, reader)).toMatchObject({ fn: tool, args: { p_all: true } });
    // The sales director's permissions: other tools across portfolios stay closed, and the mailbox is their own.
    const director = scopeFor(trader, null, { role: 'user', apps: ['contracts', 'contracts-sign', 'contracts-archive', 'sales'] });
    expect(toolCall('my_clients', { trader: 'Ann' }, director)).toMatchObject({ args: { p_all: false, p_trader: null } });
    expect(toolCall('product_buyers', { query: 'whey' }, director)).toMatchObject({ args: { p_all: false } });
    expect(toolCall('my_mail', {}, director)).toMatchObject({ args: { p_email: 'tom@np.test' } });
    expect(director.tools).not.toContain('bid_cards');
    expect(personNote(trader, director, null)).toContain('supervise sales');
    expect(personNote(trader, scopeFor(trader, null, TRADER_PERSON), null)).not.toContain('supervise sales');
    expect(toolCall('sales_traders', {}, reader)).toEqual({ fn: 'sales_traders', args: { p_all: true, p_from: null, p_to: null } });
    // Never in "Ask as".
    expect(scopeFor(admin, 'tom@np.test', { role: 'user', apps: ['sales'] }).tools.filter((t) => TOOLS_OF_SALES.includes(t))).toEqual([]);
  });

  it('passes only clean arguments to the database', () => {
    expect(toolCall('sales_stats', { from: '2026-11-01', to: '2026-02-31', trader: 'Tom', p_all: false }, boss)).toEqual({
      fn: 'sales_stats', args: { p_all: true, p_from: '2026-11-01', p_to: null, p_trader: 'Tom', p_product: null },
    });
    expect(toolCall('sales_cases', { kind: 'inquiries', state: 'no_reply', sort: 'oldest' }, boss)).toMatchObject({ args: { p_kind: 'inquiries', p_state: 'no_reply', p_sort: 'oldest', p_limit: 20 } });
    // A state of the other list and an unknown order fall back to the whole list, newest first.
    expect(toolCall('sales_cases', { kind: 'contracts', state: 'no_reply', sort: 'x' }, boss)).toMatchObject({ args: { p_kind: 'contracts', p_state: null, p_sort: 'newest' } });
    // The outcome of an inquiry (why there is no contract) filters inquiries only.
    expect(toolCall('sales_cases', { kind: 'inquiries', state: 'price' }, boss)).toMatchObject({ args: { p_state: 'price' } });
    expect(toolCall('sales_cases', { kind: 'contracts', state: 'price' }, boss)).toMatchObject({ args: { p_state: null } });
    expect(toolCall('sales_case', {}, boss)).toHaveProperty('error');
    expect(toolCall('sales_traders', { from: '2026-12-01', to: 'soon', employee: 3 }, boss)).toEqual({ fn: 'sales_traders', args: { p_all: true, p_from: '2026-12-01', p_to: null } });
    expect(sourceOf('sales_case', { id: '1-S-AA-2026' })).toEqual({ label: 'One sale step by step', detail: '1-S-AA-2026' });
  });
});
