import { describe, expect, it } from 'vitest';
import { alertLine, change30d, eur, isIctLevel, monthLabel, parseAmount, pct, sortAlerts, sortTraders, targetPct, traderIdOf, zeroLevel, type SalesAlert, type TraderRow } from './salesApi';

const row = (name: string, extra: Partial<TraderRow> = {}): TraderRow => ({
  employee_id: 1,
  full_name: name,
  ict_level: null,
  in_ranking: true,
  territory: null,
  contracts_90d: 0,
  eur_90d: 0,
  contracts_30d: 0,
  eur_30d: 0,
  eur_prev_30d: 0,
  median_eur_90d: null,
  customers_90d: 0,
  contracts_own_market_90d: 0,
  own_market_pct_90d: null,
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
    expect(eur(1234.4)).toBe('1,234 EUR');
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

describe('change30d', () => {
  it('is the change against the 30 days before, or null without them', () => {
    expect(change30d({ eur_30d: 17_575, eur_prev_30d: 96_673 })).toBe(-81.8);
    expect(change30d({ eur_30d: 100, eur_prev_30d: 0 })).toBeNull();
  });
});

describe('sortTraders', () => {
  it('sorts by a column with empty values last', () => {
    const rows = [row('B', { eur_90d: 10, within24h_pct_6w: null }), row('A', { eur_90d: 30, within24h_pct_6w: 50 }), row('C', { eur_90d: 20, within24h_pct_6w: 70 })];
    expect(sortTraders(rows, 'eur_90d', true).map((r) => r.full_name)).toEqual(['A', 'C', 'B']);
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
