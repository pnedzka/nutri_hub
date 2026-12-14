import { describe, expect, it } from 'vitest';
import { askAs, cleanContext, scopeFor, sourceOf, toolCall, TOOLS } from './apexChat';

const trader = { id: 't', email: 'tom@np.test', name: 'Tom', isAdmin: false, apps: ['apex-chat' as const] };
const admin = { ...trader, id: 'a', email: 'boss@np.test', isAdmin: true };

describe('the chat sees only what the asker may see', () => {
  it('a trader asks for their own portfolio, whatever the model puts in the tool call', () => {
    const scope = scopeFor(trader, null);
    expect(scope).toEqual({ email: 'tom@np.test', all: false, mail: true });
    const call = toolCall('client_history', { companyId: 7, p_email: 'other@np.test', p_all: true }, scope);
    expect(call).toEqual({ fn: 'client_history', args: { p_email: 'tom@np.test', p_all: false, p_company_id: 7, p_months: 24 } });
    // Only administrators may name another trader's portfolio.
    expect(toolCall('my_clients', { trader: 'Ann' }, scope)).toMatchObject({ args: { p_trader: null, p_email: 'tom@np.test', p_all: false } });
    expect(toolCall('my_clients', { trader: 'Ann' }, scopeFor(admin, null))).toMatchObject({ args: { p_trader: 'Ann', p_all: true } });
  });

  it('the mailbox is always the asker’s own, and not in "Ask as"', () => {
    expect(toolCall('my_mail', { query: 'acme', email: 'x@np.test' }, scopeFor(trader, null))).toEqual({ fn: 'my_mail', args: { p_email: 'tom@np.test', p_q: 'acme', p_days: 30 } });
    const asTrader = scopeFor(admin, askAs(admin, 'Tom@NP.test'));
    expect(asTrader).toEqual({ email: 'tom@np.test', all: false, mail: false });
    expect(toolCall('my_mail', {}, asTrader)).toHaveProperty('error');
  });

  it('only administrators ask as someone else', () => {
    expect(() => askAs(trader, 'ann@np.test')).toThrow(/administrators/);
    expect(askAs(trader, '')).toBeNull();
    expect(askAs(admin, 'boss@np.test')).toBeNull();
    expect(() => askAs(admin, 'not an e-mail')).toThrow();
  });

  it('every tool has a call, unknown ones and missing ids are errors', () => {
    for (const tool of TOOLS) expect(toolCall(tool.name, { query: 'whey', companyId: 1 }, scopeFor(admin, null))).toHaveProperty('fn');
    expect(toolCall('drop_tables', {}, scopeFor(admin, null))).toHaveProperty('error');
    expect(toolCall('client_history', {}, scopeFor(admin, null))).toHaveProperty('error');
  });

  it('names sources and keeps only a clean context', () => {
    expect(sourceOf('supplier_offers', { query: 'whey' })).toEqual({ label: 'Supplier offers', detail: 'whey' });
    expect(cleanContext({ label: ' Contract S-1 ', client: 5 })).toEqual({ label: 'Contract S-1', client: null, product: null });
    expect(cleanContext({})).toBeNull();
  });
});
