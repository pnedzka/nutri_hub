import { describe, expect, it } from 'vitest';
import { dayLabel, groupUpdates, isActionKind, isOpenTodo, type NotificationItem } from './notifications';

const item = (id: string, subject: string | null, created_at: string): NotificationItem => ({
  id, module: 'contracts', kind: 'contracts.sign', title: id, body: null, link: null, created_at, read_at: null, action: false, subject, resolved_at: null, resolved_by: null,
});

describe('to do and updates', () => {
  it('knows the kinds that ask to act', () => {
    expect(isActionKind('contracts.sign.turn')).toBe(true);
    expect(isActionKind('contracts.reminder.turn')).toBe(true);
    expect(isActionKind('leave.submitted')).toBe(true);
    expect(isActionKind('calendar.invited')).toBe(true);
    expect(isActionKind('contracts.sign')).toBe(false);
    expect(isActionKind('news.published')).toBe(false);
    expect(isOpenTodo({ action: true, resolved_at: null })).toBe(true);
    expect(isOpenTodo({ action: true, resolved_at: '2026-12-09T10:00:00Z' })).toBe(false);
  });

  it('groups the updates of one subject on one day', () => {
    const groups = groupUpdates([
      item('a', 'contract:S/1', '2026-12-09T12:00:00Z'),
      item('b', null, '2026-12-09T11:00:00Z'),
      item('c', 'contract:S/1', '2026-12-09T10:00:00Z'),
      item('d', 'contract:S/1', '2026-12-08T10:00:00Z'),
    ]);
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([['a', 'c'], ['b'], ['d']]);
  });

  it('labels days', () => {
    const now = new Date('2026-12-09T15:00:00');
    expect(dayLabel('2026-12-09T08:00:00', now)).toBe('Today');
    expect(dayLabel('2026-12-08T08:00:00', now)).toBe('Yesterday');
    expect(dayLabel('2026-12-01T08:00:00', now)).toMatch(/1 Dec/);
  });
});
