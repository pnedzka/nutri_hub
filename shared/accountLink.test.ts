import { describe, expect, it } from 'vitest';
import { inviteExpires } from './accountLink';

const NOW = new Date('2026-12-30T11:00:00Z');

describe('inviteExpires', () => {
  it('is 72 hours without a start date, and when the person has already started', () => {
    for (const start of [null, undefined, '', '2026-12-01', 'nonsense']) expect(inviteExpires(start, NOW).toISOString()).toBe('2027-01-02T11:00:00.000Z');
  });
  it('waits for a later start: the account made before New Year works on the first day', () => {
    expect(inviteExpires('2027-01-04', NOW).toISOString()).toBe('2027-01-07T00:00:00.000Z');
  });
  it('never waits longer than 60 days', () => {
    expect(inviteExpires('2027-12-01', NOW).toISOString()).toBe('2027-02-28T11:00:00.000Z');
  });
});
