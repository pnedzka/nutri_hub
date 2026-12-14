import { describe, expect, it } from 'vitest';
import { calendarArgs, compactItem, intranetToolAllowed, type IntranetPerson } from './apexIntranet';

const person = (role: 'admin' | 'user', apps: string[], department: string | null = 'Trade'): IntranetPerson => ({ id: 'p', name: 'Tom', role, apps, department });

describe('AI Assistant: Leave and the company calendar', () => {
  it('uses the rules of Leave and the Calendar widget', () => {
    const trader = person('user', ['apex-chat', 'leave']);
    expect(intranetToolAllowed('my_leave', trader, true)).toBe(true);
    expect(intranetToolAllowed('company_calendar', trader, true)).toBe(true);
    // Leave not released here, or no Leave: no leave tool and no calendar (unless "Full calendar").
    expect(intranetToolAllowed('my_leave', trader, false)).toBe(false);
    expect(intranetToolAllowed('company_calendar', person('user', ['apex-chat']), true)).toBe(false);
    expect(intranetToolAllowed('company_calendar', person('user', ['apex-chat', 'calendar-all']), false)).toBe(true);
    expect(intranetToolAllowed('my_leave', person('admin', []), true)).toBe(true);
    // No account (e.g. "Ask as" an unknown e-mail) and unknown tools: nothing.
    expect(intranetToolAllowed('my_leave', null, true)).toBe(false);
    expect(intranetToolAllowed('drop_tables', person('admin', []), true)).toBe(false);
  });

  it('checks the days asked for', () => {
    expect(calendarArgs({}, '2026-12-14')).toEqual({ from: '2026-12-14', days: 7 });
    expect(calendarArgs({ from: '2026-12-21', days: 3 }, '2026-12-14')).toEqual({ from: '2026-12-21', days: 3 });
    expect(calendarArgs({ from: 'next week', days: 500 }, '2026-12-14')).toEqual({ from: '2026-12-14', days: 42 });
    expect(calendarArgs({ days: 0 }, '2026-12-14')).toEqual({ from: '2026-12-14', days: 1 });
  });

  it('gives the model what and when, with the last day of all-day entries', () => {
    const away = compactItem({ id: 'leave-1', kind: 'absence', title: 'Ann', detail: 'Absent', start: '2026-12-21', end: '2026-12-24', allDay: true, location: null, canDelete: true });
    expect(away).toEqual({ kind: 'absence', title: 'Ann', detail: 'Absent', firstDay: '2026-12-21', lastDay: '2026-12-23' });
    const meeting = compactItem({ id: 'event-x', kind: 'event', title: 'Board', detail: null, start: '2026-12-15T09:00:00+01:00', end: '2026-12-15T10:00:00+01:00', allDay: false, location: 'Rzeszów', myResponse: 'going' });
    expect(meeting).toEqual({ kind: 'event', title: 'Board', start: '2026-12-15T09:00:00+01:00', end: '2026-12-15T10:00:00+01:00', location: 'Rzeszów', myInvitation: 'going' });
  });
});
