import { describe, expect, it } from 'vitest';
import { callCost, usageCost } from './aiPrices';
import { addDays, alertsNow, budgetStates, cleanBudgets, compact, dayView, guessArea, modelName, monthView, safePerDay, usd, type AiCostsData, type CallRow, type UsageRow } from './aiCosts';

const TODAY = '2027-03-17'; // a Wednesday

const usage = (day: string, ref: string, cost: number, model = 'claude-sonnet-5-6'): UsageRow => ({ day, ref, model, input: 1000, cacheWrite: 0, cacheRead: 500, output: 100, requests: 1, cost });
const callRow = (day: string, source: CallRow['source'], ref: string, cost: number): CallRow => ({ ...usage(day, ref, cost), source });
const data = (patch: Partial<AiCostsData> = {}): AiCostsData => ({
  usage: [],
  calls: [],
  sources: [
    { source: 'anthropic', ref: 'k1', name: 'automation key', area: 'automations', manual: false },
    { source: 'anthropic', ref: 'k2', name: 'app key', area: 'owner-lookup', manual: true },
    { source: 'n8n', ref: 'w1', name: 'Workflow one', area: 'automations', manual: false },
  ],
  budgets: {},
  alerts: [],
  sync: [],
  tools: [
    { id: 1, name: 'Tool A', account: '', cycle: 'monthly', active: true, group: 'ai' },
    { id: 2, name: 'Tool B', account: 'X', cycle: 'monthly', active: true, group: 'infra' },
    { id: 3, name: 'Tool C', account: '', cycle: 'monthly', active: true, group: null },
  ],
  invoices: [],
  ...patch,
});
const invoice = (toolId: number, month: string, usd_: number, credits = false, day = '10') => ({ toolId, month, issuedOn: `${month}-${day}`, amount: usd_, currency: 'USD', usd: usd_, credits });
/** Every day from `from` to the day before TODAY, and what the Console has of today. */
const steady = (from: string, cost: number, ref = 'k1') => {
  const rows: UsageRow[] = [];
  for (let d = from; d < TODAY; d = addDays(d, 1)) rows.push(usage(d, ref, cost));
  return rows;
};
const synced = [{ source: 'anthropic' as const, attemptedAt: null, syncedAt: `${TODAY}T10:00:00Z`, dataUntil: `${TODAY}T06:00:00Z`, error: null }];

describe('prices', () => {
  it('prices a call by its model', () => {
    expect(usageCost('claude-opus-5-6', { input_tokens: 1e6, output_tokens: 1e6 })).toBeCloseTo(24);
    expect(usageCost('claude-sonnet-5-6', { cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6 })).toBeCloseTo(2.6);
    expect(usageCost('claude-haiku-4-5-20251001', { input_tokens: 1e6 })).toBeCloseTo(1);
  });
  it('charges a long Haiku prompt five times more', () => {
    expect(callCost('claude-haiku-5-5', { input_tokens: 200_000 })).toBeCloseTo(0.1);
    expect(callCost('claude-haiku-5-5', { input_tokens: 90_000 })).toBeCloseTo(0.009);
  });
});

describe('monthView with the Console', () => {
  it('adds the API and the invoices, and forecasts the rest of the month', () => {
    const d = data({ usage: steady('2027-02-01', 2), sync: synced, invoices: [invoice(1, '2027-02', 30), invoice(2, '2027-03', 50), invoice(2, '2027-02', 40), invoice(1, '2027-03', 100, true)] });
    const view = monthView(d, '2027-03', TODAY);
    expect(view.official).toBe(true);
    expect(view.api).toBeCloseTo(32); // 16 finished days; the credits bought are not a cost on top
    expect(view.spent).toBeCloseTo(82);
    // 15 days left with today at $2, and last month's invoice of Tool A still to come.
    expect(view.forecast).toBeCloseTo(82 + 30 + 30);
    expect(view.fixedCosts.filter((f) => f.expected).map((f) => f.name)).toEqual(['Tool A']);
    expect(view.before).toBeCloseTo(28 * 2 + 70);
    expect(view.apiPerDay).toBeCloseTo(2);
    expect(view.days.at(-1)!.forecast).toBeCloseTo(view.forecast);
    expect(view.days.find((x) => x.day === TODAY)!.spent).toBeCloseTo(82);
    expect(view.days.at(-1)!.spent).toBeNull();
  });
  it('trusts the Console for finished days and our own calls for the last hours', () => {
    const d = data({ usage: [...steady('2027-03-01', 2), usage(TODAY, 'k1', 0.5)], sync: synced, calls: [callRow('2027-03-16', 'n8n', 'w1', 9), callRow(TODAY, 'n8n', 'w1', 1.5), callRow(TODAY, 'intranet', 'recruitment', 4)] });
    const view = monthView(d, '2027-03', TODAY);
    // No key belongs to the Intranet, so its calls are inside another key and are not added again.
    expect(view.api).toBeCloseTo(33.5);
    expect(view.areas.find((a) => a.area === 'automations')!.items.map((i) => i.name)).toEqual(['Not itemised', 'Workflow one']);
  });
  it('separates weekends in the forecast', () => {
    const rows = steady('2027-02-01', 0).map((r) => ({ ...r, cost: [0, 6].includes(new Date(`${r.day}T00:00:00Z`).getUTCDay()) ? 0 : 1 }));
    const view = monthView(data({ usage: rows, sync: synced }), '2027-03', TODAY);
    expect(view.forecast).toBeCloseTo(23); // the working days of March 2027
  });
  it('shows a finished month without a forecast on top', () => {
    const view = monthView(data({ usage: steady('2027-02-01', 1), sync: synced, invoices: [invoice(1, '2027-01', 30)] }), '2027-02', TODAY);
    expect(view.current).toBe(false);
    expect(view.spent).toBeCloseTo(28);
    expect(view.forecast).toBeCloseTo(28);
  });
});

describe('monthView without the Console', () => {
  it('uses the credits bought, without counting known calls twice', () => {
    const d = data({ calls: [callRow('2027-03-02', 'n8n', 'w1', 5)], invoices: [invoice(1, '2027-03', 20, true), invoice(1, '2027-02', 60, true)] });
    const view = monthView(d, '2027-03', TODAY);
    expect(view.official).toBe(false);
    expect(view.api).toBeCloseTo(20);
    expect(view.areas.find((a) => a.area === 'automations')!.spent).toBeCloseTo(5);
    expect(view.areas.find((a) => a.area === 'other')!.spent).toBeCloseTo(15);
    expect(view.forecast).toBeCloseTo(60);
  });
  it('is empty without any data', () => {
    const view = monthView(data(), '2027-03', TODAY);
    expect(view.spent).toBe(0);
    expect(view.forecast).toBe(0);
  });
});

describe('dayView', () => {
  const d = data({
    usage: [...steady('2027-02-01', 2), usage('2027-03-16', 'k2', 1, 'claude-opus-5-6'), usage(TODAY, 'k1', 0.5)],
    calls: [callRow('2027-03-16', 'n8n', 'w1', 1.5), callRow('2027-03-15', 'n8n', 'w1', 0.3)],
    sync: synced,
    invoices: [invoice(1, '2027-03', 100, true, '16'), invoice(2, '2027-03', 50, false, '16'), invoice(2, '2027-02', 40)],
  });
  it('gives one day the way the month counts it', () => {
    const day = dayView(d, '2027-03-16', TODAY);
    expect([day.api, day.fixed, day.spent, day.complete]).toEqual([3, 50, 53, true]); // the credits are not a cost of the day
    expect(day.api).toBeCloseTo(monthView(d, '2027-03', TODAY).days.find((x) => x.day === '2027-03-16')!.apiTotal);
    expect(day.areas.find((a) => a.area === 'automations')!.items.map((i) => [i.name, i.usd])).toEqual([['Workflow one', 1.5], ['Not itemised', 0.5]]);
    expect(day.models.map((m) => [m.model, m.usd])).toEqual([['claude-sonnet-5-6', 2], ['claude-opus-5-6', 1]]);
  });
  it('says when the Console does not have the whole day', () => {
    expect(dayView(d, TODAY, TODAY)).toMatchObject({ api: 0.5, complete: false });
  });
});

describe('budgets and alerts', () => {
  const d = data({ usage: steady('2027-02-01', 2), sync: synced, budgets: { total: 40, automations: 200 } });
  it('says how each budget stands', () => {
    const view = monthView(d, '2027-03', TODAY);
    expect(budgetStates(view, d.budgets).map((b) => [b.area, b.level])).toEqual([['total', 'warning'], ['automations', 'ok']]);
    expect(safePerDay(view, 60)).toBeCloseTo(28 / 14);
  });
  it('sends the highest step and the forecast once per limit', () => {
    const alerts = alertsNow(d, TODAY);
    expect(alerts.map((a) => a.key)).toEqual(['spent:total:2027-03:40:80', 'forecast:total:2027-03:40']);
    expect(alertsNow({ ...d, budgets: { total: 30 } }, TODAY).map((a) => a.key)).toEqual(['spent:total:2027-03:30:100']);
  });
  it('says how much is used, not which step was passed', () => {
    const { spent } = monthView(d, '2027-03', TODAY);
    const [near] = alertsNow({ ...d, budgets: { total: spent / 0.875 } }, TODAY);
    expect(near.title).toBe('All AI spending: 87% of the budget used');
  });
  it('does not trust the forecast in the first days', () => {
    const early = { ...d, usage: d.usage.filter((r) => r.day < '2027-03-03'), sync: [{ ...synced[0], dataUntil: '2027-03-03T06:00:00Z' }], budgets: { total: 40 } };
    expect(alertsNow(early, '2027-03-03')).toEqual([]);
  });
  it('notices an unusual day', () => {
    const spike = { ...d, budgets: {}, usage: d.usage.map((r) => (r.day === '2027-03-16' ? { ...r, cost: 20 } : r)) };
    expect(alertsNow(spike, TODAY).map((a) => a.key)).toEqual(['spike:automations:2027-03-16']);
  });
  it('says when a source stops answering', () => {
    const now = new Date(`${TODAY}T12:00:00Z`);
    const broken = { ...d, budgets: {}, sync: [{ ...synced[0], error: 'No answer.', syncedAt: '2027-03-15T00:00:00Z' }] };
    expect(alertsNow(broken, TODAY, now).map((a) => a.kind)).toEqual(['stale']);
    expect(alertsNow({ ...d, budgets: {}, sync: [{ ...synced[0], error: 'No answer.' }] }, TODAY, now)).toEqual([]);
  });
  it('checks the limits from the form', () => {
    expect(cleanBudgets({ total: 99.999, other: null })).toEqual({ total: 100, other: null });
    expect(() => cleanBudgets({ total: 0 })).toThrow();
    expect(() => cleanBudgets({ rent: 5 })).toThrow();
    expect(() => cleanBudgets({})).toThrow();
  });
});

describe('words', () => {
  it('formats amounts, counts and models', () => {
    expect([usd(0), usd(0.004), usd(4.5), usd(1234.5), usd(-3)]).toEqual(['0 USD', '<0.01 USD', '4.50 USD', '1 235 USD', '−3.00 USD']);
    expect([compact(950), compact(12_400), compact(3_000_000)]).toEqual(['950', '12.4K', '3M']);
    expect(modelName('claude-sonnet-5-6')).toBe('Claude Sonnet 5.6');
    expect(modelName('claude-haiku-4-5-20251001')).toBe('Claude Haiku 4.5');
    expect(guessArea('n8n production')).toBe('automations');
    expect(guessArea('something')).toBe('other');
  });
});
