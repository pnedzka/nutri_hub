import { expect, it } from 'vitest';
import { monthGoal } from './clientMeetings';

it('says that a month missed the threshold only when it has ended and meetings were already kept', () => {
  expect(monthGoal(false, '2026-11', '2027-02-03')).toBeNull();
  expect(monthGoal(false, '2027-02', '2027-02-03')).toBeNull();
  expect(monthGoal(false, '2027-01', '2027-02-03')).toBe(false);
  expect(monthGoal(true, '2027-02', '2027-02-03')).toBe(true);
  expect(monthGoal(null, '2027-01', '2027-02-03')).toBeNull();
});
