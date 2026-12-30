import { describe, expect, it } from 'vitest';
import { alertLine, eur, inquiryReason, inquiryStage, sharePct, topReasons, isIctLevel, purchaseLine, resultRule, weightedSalesLine, quarterForecast, quarterLabel, monthLabel, parseAmount, pct, periodChange, periodFromSearch, periodProblem, periodSearch, presetRange, rangeLabel, sortAlerts, sortTraders, targetPct, traderIdOf, zeroLevel, type SalesAlert, type TraderRow } from './salesApi';

const row = (name: string, extra: Partial<TraderRow> = {}): TraderRow => ({
  employee_id: 1,
  full_name: name,
  ict_level: null,
  in_ranking: true,
  territory: null,
  contracts: 0,
  eur: 0,
  prev_contracts: 0,
  prev_eur: 0,
  median_eur: null,
  customers: 0,
  contracts_own_market: 0,
  own_market_pct: null,
  last_contract_at: null,
  days_since_last_contract: null,
  emails_sent_6w: null,
  ext_addresses_6w: null,
  threads_replied_pct_6w: null,
  customer_answered_pct_6w: null,
  median_reply_h_6w: null,
  within24h_pct_6w: null,
  email_history_gap: null,
  email_data_since: null,
  ...extra,
});

const alert = (code: string, value: number, extra: Partial<SalesAlert> = {}): SalesAlert => ({
  code,
  label: 'x',
  employee_id: 1,
  full_name: 'A',
  subject: null,
  value,
  threshold: null,
  detail: null,
  ...extra,
});

describe('sales formatting', () => {
  it('formats euros, compact for big sums', () => {
    expect(eur(1234.4)).toBe('1 234 EUR');
    expect(eur(2_374_066, true)).toBe('2.4M EUR');
    expect(eur(345_600, true)).toBe('346k EUR');
    expect(eur(null)).toBe('–');
  });

  it('formats percentages and months', () => {
    expect(pct(48.25, 1)).toBe('48.3%');
    expect(pct(null)).toBe('–');
    expect(monthLabel('2026-11-01')).toBe('Nov');
    expect(monthLabel('2026-11-01', true)).toBe('Nov 2026');
  });
});

describe('periodChange', () => {
  it('is the change against the period before, or null without it', () => {
    expect(periodChange({ eur: 17_575, prev_eur: 96_673 })).toBe(-81.8);
    expect(periodChange({ eur: 100, prev_eur: 0 })).toBeNull();
  });
});

describe('periods', () => {
  const today = '2026-12-04';
  it('turns the shortcuts into days, both ends included', () => {
    expect(presetRange('30d', today)).toEqual({ from: '2026-11-05', to: today });
    expect(presetRange('90d', today)).toEqual({ from: '2026-09-06', to: today });
    expect(presetRange('month', today)).toEqual({ from: '2026-12-01', to: today });
    expect(presetRange('last-month', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('quarter', today)).toEqual({ from: '2026-10-01', to: today });
    expect(presetRange('last-quarter', today)).toEqual({ from: '2026-07-01', to: '2026-09-30' });
    expect(presetRange('ytd', today)).toEqual({ from: '2026-01-01', to: today });
    expect(presetRange('12m', today)).toEqual({ from: '2025-12-05', to: today });
  });
  it('crosses the year for last month and last quarter in January', () => {
    expect(presetRange('last-month', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('last-quarter', '2027-01-15')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
  });
  it('reads the period from the address, with 90 days as the default', () => {
    expect(periodFromSearch(new URLSearchParams(''), today)).toEqual({ preset: '90d', from: '2026-09-06', to: today });
    expect(periodFromSearch(new URLSearchParams('period=last-month'), today)).toEqual({ preset: 'last-month', from: '2026-11-01', to: '2026-11-30' });
    expect(periodFromSearch(new URLSearchParams('from=2026-01-10&to=2026-02-20'), today)).toEqual({ preset: 'custom', from: '2026-01-10', to: '2026-02-20' });
    // A wrong range or shortcut falls back to the default.
    expect(periodFromSearch(new URLSearchParams('from=2026-03-01&to=2026-02-01'), today).preset).toBe('90d');
    expect(periodFromSearch(new URLSearchParams('from=2026-02-30&to=2026-03-01'), today).preset).toBe('90d');
    expect(periodFromSearch(new URLSearchParams('period=forever'), today).preset).toBe('90d');
  });
  it('writes the period to the address, leaving the default out', () => {
    expect(periodSearch({ preset: '90d', from: '', to: '' })).toBe('');
    expect(periodSearch({ preset: 'ytd', from: '', to: '' })).toBe('period=ytd');
    expect(periodSearch({ preset: 'custom', from: '2026-01-10', to: '2026-02-20' })).toBe('from=2026-01-10&to=2026-02-20');
  });
  it('checks a custom range', () => {
    expect(periodProblem('2026-01-01', '2026-01-01')).toBeNull();
    expect(periodProblem(null, '2026-01-01')).toMatch(/Choose/);
    expect(periodProblem('2026-02-01', '2026-01-01')).toMatch(/start before it ends/);
    expect(periodProblem('2019-12-31', '2020-02-01')).toMatch(/2020/);
    expect(periodProblem('2020-01-01', '2026-01-01')).toMatch(/5 years/);
  });
  it('names a range', () => {
    expect(rangeLabel('2026-10-01', '2026-12-04')).toBe('1 Oct – 4 Dec 2026');
    expect(rangeLabel('2025-12-05', '2026-12-04')).toBe('5 Dec 2025 – 4 Dec 2026');
    expect(rangeLabel('2026-12-04', '2026-12-04')).toBe('4 Dec 2026');
  });
});

describe('sortTraders', () => {
  it('sorts by a column with empty values last', () => {
    const rows = [row('B', { eur: 10, within24h_pct_6w: null }), row('A', { eur: 30, within24h_pct_6w: 50 }), row('C', { eur: 20, within24h_pct_6w: 70 })];
    expect(sortTraders(rows, 'eur', true).map((r) => r.full_name)).toEqual(['A', 'C', 'B']);
    expect(sortTraders(rows, 'within24h_pct_6w', false).map((r) => r.full_name)).toEqual(['A', 'C', 'B']);
    expect(sortTraders(rows, 'full_name', false).map((r) => r.full_name)).toEqual(['A', 'B', 'C']);
  });
});

describe('alerts', () => {
  it('puts complaints and missing contracts first, bigger drops before smaller', () => {
    const sorted = sortAlerts([alert('client_share', 35), alert('drop_30d', -64.8), alert('drop_30d', -100), alert('complaints', 2), alert('no_contract', 35)]);
    expect(sorted.map((a) => `${a.code}:${a.value}`)).toEqual(['complaints:2', 'no_contract:35', 'drop_30d:-100', 'drop_30d:-64.8', 'client_share:35']);
  });

  it('describes each alert in English', () => {
    expect(alertLine(alert('no_contract', 35, { threshold: 21 }))).toBe('No sales contract for 35 days (alert after 21).');
    expect(alertLine(alert('client_share', 35.3, { subject: 'Acme', threshold: 25 }))).toBe("Acme is 35.3% of the team's value in 90 days (alert from 25%).");
  });
});

describe('traderIdOf', () => {
  it('accepts only a number', () => {
    expect(traderIdOf('15')).toBe(15);
    expect(traderIdOf('15; drop')).toBeNull();
    expect(traderIdOf(undefined)).toBeNull();
  });
});

describe('settings', () => {
  it('reads amounts typed in different ways', () => {
    expect(parseAmount('12 500', 'X')).toBe(12500);
    expect(parseAmount('12,500', 'X')).toBe(12500);
    expect(parseAmount('12,500.50', 'X')).toBe(12500.5);
    expect(parseAmount('12500,5', 'X')).toBe(12500.5);
    expect(parseAmount('', 'X')).toBeNull();
    expect(() => parseAmount('-5', 'Calls')).toThrow('Calls must be a number.');
    expect(() => parseAmount('abc', 'Calls')).toThrow('Calls must be a number.');
    expect(() => parseAmount('200000000', 'Target')).toThrow('Target must be between 0 and 100,000,000.');
  });

  it('works out the break-even and the share of the target', () => {
    expect(zeroLevel(15000, 6000)).toBe(21000);
    expect(zeroLevel(15000, null)).toBeNull();
    expect(targetPct(75000, 150000)).toBe(50);
    expect(targetPct(75000, null)).toBeNull();
    expect(isIctLevel('Senior ICT')).toBe(true);
    expect(isIctLevel('Business Development Manager')).toBe(true);
    expect(isIctLevel('Manager')).toBe(false);
  });
});

describe('break-even', () => {
  const row = (name: string, margin?: { eur: number; breakEvenEur: number | null; targetEur: number | null }) =>
    ({
      full_name: name,
      eur: 0,
      margin: margin && { ...margin, prevEur: 0, purchaseEur: 0, transactions: 0 },
    }) as unknown as TraderRow & { margin?: never };

  it('forecasts the quarter at the pace so far', () => {
    expect(quarterForecast(10000, 45, 90)).toBe(20000);
    expect(quarterForecast(3612, 66, 92)).toBe(5034.91);
    expect(quarterForecast(1000, 0, 90)).toBeNull();
    expect(quarterForecast(1000, 95, 90)).toBeNull();
  });

  it('names the quarter', () => {
    expect(quarterLabel('2027-01-01')).toBe('Q1 2027');
    expect(quarterLabel('2026-10-01')).toBe('Q4 2026');
  });

  it('says how much of the purchases is in the result', () => {
    expect(resultRule({ purchaseWeightPct: 20 })).toMatch(/^the margin of the sales \+ 20% of/);
    expect(resultRule({ purchaseWeightPct: 100, salesWeightPct: 20 })).toMatch(/^the margin of the purchases \+ 20% of the margin of the sales/);
    expect(weightedSalesLine({ salesCountedEur: 400, salesWeightPct: 20 })).toBe(`20% in the result = ${eur(400, true)}`);
    expect(purchaseLine({ purchaseCountedEur: 20_000, purchaseWeightPct: 20 })).toBe(`20% in the result = ${eur(20_000, true)}`);
    expect(purchaseLine({})).toBe('margin');
  });

  it('sorts by break-even %, traders without a position last', () => {
    const rows = [
      row('Low', { eur: 5000, breakEvenEur: 20000, targetEur: 36000 }),
      row('None'),
      row('High', { eur: 30000, breakEvenEur: 20000, targetEur: 36000 }),
      row('No position', { eur: 50000, breakEvenEur: null, targetEur: null }),
    ];
    expect(sortTraders(rows, 'break_even_pct', true).map((r) => r.full_name)).toEqual(['High', 'Low', 'None', 'No position']);
    expect(sortTraders(rows, 'margin', true).map((r) => r.full_name)).toEqual(['No position', 'High', 'Low', 'None']);
  });

  it('explains the pace alert', () => {
    const alert = { code: 'break_even_pace', label: '', employee_id: 1, full_name: 'A', subject: null, value: 25.2, threshold: 100, detail: null } as SalesAlert;
    expect(alertLine(alert)).toBe("At this quarter's pace the result reaches 25% of the break-even (alert below 100%).");
    expect(sortAlerts([{ ...alert, code: 'client_share' }, alert]).map((a) => a.code)).toEqual(['break_even_pace', 'client_share']);
  });
});

describe('customer inquiries', () => {
  it('gives a share in whole percent, or null without inquiries', () => {
    expect(sharePct(11, 20)).toBe(55);
    expect(sharePct(1, 3)).toBe(33);
    expect(sharePct(0, 0)).toBeNull();
  });

  it('lists the reasons of no contract from the most frequent, without those still in progress', () => {
    expect(topReasons({ in_progress: 12, price: 1, we_did_not_reply: 9, customer_silent: 4, unclear: 0 }, 2)).toEqual([
      { code: 'we_did_not_reply', count: 9 },
      { code: 'customer_silent', count: 4 },
    ]);
    expect(topReasons({ in_progress: 3 })).toEqual([]);
  });

  it('names reasons and stages, and passes an unknown code through', () => {
    expect(inquiryReason('customer_silent')).toBe('Client went silent');
    expect(inquiryStage('offer_no_contract')).toBe('Offer, no contract');
    expect(inquiryReason('new_code')).toBe('new_code');
  });
});
