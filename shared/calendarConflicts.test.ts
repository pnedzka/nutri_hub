import { describe, expect, it } from 'vitest';
import { conflictText, daysRange, overlaps, touchedDays } from './calendarConflicts';

describe('clashes in the calendar', () => {
  it('ranges that only touch do not clash', () => {
    expect(overlaps('2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', '2027-01-04T10:00:00Z', '2027-01-04T11:00:00Z')).toBe(false);
    expect(overlaps('2027-01-04T09:00:00Z', '2027-01-04T10:01:00Z', '2027-01-04T10:00:00Z', '2027-01-04T11:00:00Z')).toBe(true);
  });
  it('whole days are Polish days', () => {
    expect(daysRange('2027-01-04', '2027-01-05')).toEqual({ start: '2027-01-03T23:00:00.000Z', end: '2027-01-05T23:00:00.000Z' });
    expect(touchedDays('2027-01-03T23:00:00.000Z', '2027-01-05T23:00:00.000Z')).toEqual({ first: '2027-01-04', last: '2027-01-05' });
  });
  it('says who, what and when, with the day over several days', () => {
    const c = { userId: 'a', name: 'Tom Trader', kind: 'meeting' as const, title: 'Meeting with a client', start: '2027-01-04T09:00:00Z', end: '2027-01-04T10:00:00Z', allDay: false };
    expect(conflictText(c)).toBe('Tom Trader: Meeting with a client, 10:00–11:00');
    expect(conflictText(c, true)).toBe('Tom Trader: Meeting with a client, 4 Jan, 10:00–11:00');
    expect(conflictText({ ...c, userId: null, allDay: true })).toBe('Everyone: Meeting with a client, all day');
  });
});
