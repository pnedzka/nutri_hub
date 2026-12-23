import { describe, expect, it } from 'vitest';
import { formatDay, formatDayRange, formatDayTime, formatMoney, formatNumber, formatWholeMoney } from './format.ts';

describe('one notation of amounts, quantities and dates', () => {
  it('writes amounts with a space between thousands and two decimals', () => {
    expect(formatMoney(17002, 'EUR')).toBe('17 002.00 EUR');
    expect(formatMoney(1234567.5, 'PLN')).toBe('1 234 567.50 PLN');
    expect(formatWholeMoney(1234567.4)).toBe('1 234 567 EUR');
  });

  it('writes quantities without needless zeros', () => {
    expect(formatNumber(1000)).toBe('1 000');
    expect(formatNumber(1250.5)).toBe('1 250.5');
  });

  it('writes days and moments in Polish time', () => {
    expect(formatDay('2026-11-24')).toBe('24 Nov 2026');
    expect(formatDay('2026-11-23T23:30:00Z')).toBe('24 Nov 2026');
    expect(formatDayTime('2026-11-24T06:14:00Z')).toBe('24 Nov 2026, 07:14');
    expect(formatDay(null, '–')).toBe('–');
  });

  it('writes a range without repeating the month and the year', () => {
    expect(formatDayRange('2026-12-12', '2026-12-12')).toBe('12 Dec 2026');
    expect(formatDayRange('2026-12-12', '2026-12-19')).toBe('12–19 Dec 2026');
    expect(formatDayRange('2026-11-28', '2026-12-04')).toBe('28 Nov – 4 Dec 2026');
    expect(formatDayRange('2026-12-28', '2027-01-04')).toBe('28 Dec 2026 – 4 Jan 2027');
  });
});
