import { describe, expect, it } from 'vitest';
import { calendarArgs, compactItem, contractScope, contractStatuses, deliveryScope, intranetToolAllowed, OPEN_CONTRACT_STATUSES, ownTotals, type IntranetPerson } from './apexIntranet';

const person = (role: 'admin' | 'user', apps: string[], department: string | null = 'Trade'): IntranetPerson => ({ id: 'p', name: 'Tom', email: 'tom@example.com', role, apps, department });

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

describe('AI Assistant: contract statuses', () => {
  it('sees the same contracts as the Contracts module', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'contracts';
    try {
      expect(intranetToolAllowed('my_contracts', person('user', ['apex-chat', 'contracts']))).toBe(true);
      expect(intranetToolAllowed('my_contracts', person('user', ['apex-chat', 'contracts-view']))).toBe(true);
      expect(intranetToolAllowed('my_contracts', person('user', ['apex-chat', 'leave']))).toBe(false);
      process.env.VITE_HUB_MODULES = 'leave';
      expect(intranetToolAllowed('my_contracts', person('admin', []))).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
    // A trader sees only their own; administration, signers, View contracts and admins see all.
    expect(contractScope(person('user', ['contracts'])).all).toBe(false);
    expect(contractScope(person('user', ['contracts', 'contracts-for-others'])).createdBy).toBe(true);
    expect(contractScope(person('user', ['contracts-admin'])).all).toBe(true);
    expect(contractScope(person('user', ['contracts-view'])).all).toBe(true);
    expect(contractScope(person('admin', [])).all).toBe(true);
  });

  it('knows what waits for whom', () => {
    expect(contractScope(person('user', ['contracts'])).waiting).toEqual([]);
    expect(contractScope(person('user', ['contracts-admin'])).waiting).toEqual(['admin_review']);
    expect(contractScope(person('admin', [], 'Board')).waiting).toEqual(['admin_review', 'signature', 'board']);
    expect(contractScope(person('admin', [], 'Trade')).waiting).toEqual(['admin_review', 'signature']);
    expect(contractStatuses('open', [])).toEqual(OPEN_CONTRACT_STATUSES);
    expect(contractStatuses('waiting_for_me', ['signature'])).toEqual(['signature']);
    expect(contractStatuses('returned', [])).toEqual(['returned']);
    expect(contractStatuses('anything', [])).toBeNull();
    expect(contractStatuses(undefined, [])).toBeNull();
  });
});

describe('AI Assistant: deliveries, complaints, news and results', () => {
  it('follows the modules and widgets', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'contracts,complaints,news';
    try {
      const trader = person('user', ['apex-chat', 'contracts', 'complaints', 'news']);
      for (const tool of ['deliveries', 'complaints', 'company_news', 'sales_results']) expect(intranetToolAllowed(tool, trader)).toBe(true);
      const basic = person('user', ['apex-chat', 'leave'], 'Finances');
      for (const tool of ['deliveries', 'complaints', 'company_news', 'sales_results']) expect(intranetToolAllowed(tool, basic)).toBe(false);
      expect(intranetToolAllowed('company_news', person('user', ['news'], 'Finances'))).toBe(true);
      expect(intranetToolAllowed('deliveries', person('user', ['contracts-view'], 'Logistics'))).toBe(true);
      process.env.VITE_HUB_MODULES = 'leave';
      expect(intranetToolAllowed('complaints', trader)).toBe(false);
      expect(intranetToolAllowed('company_news', trader)).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
  });

  it('shows traders only the deliveries of their own contracts', () => {
    expect(deliveryScope(person('user', ['contracts']))).toBe('own');
    expect(deliveryScope(person('user', ['contracts', 'contracts-for-others']))).toBe('own');
    expect(deliveryScope(person('user', ['contracts-view']))).toBe('all');
    expect(deliveryScope(person('user', ['contracts-sign']))).toBe('all');
    expect(deliveryScope(person('admin', []))).toBe('all');
  });

  it("counts only the person's own contracts", () => {
    const rows = [
      { contract_id: 'S1', contract_type: 'S', status: 'signed', owner_name: 'Tom  Smith', created_at: '2026-12-01', value_eur: '1000.4' },
      { contract_id: 'S2', contract_type: 'S', status: 'signed', owner_name: 'Ann Lee', created_at: '2026-12-02', value_eur: 5000 },
      { contract_id: 'P1', contract_type: 'P', status: 'signed', owner_name: 'tom smith', created_at: '2026-12-03', value_eur: null },
    ];
    expect(ownTotals(rows, 'Tom Smith')).toEqual({ sales: { contracts: 1, eur: 1000 }, purchases: { contracts: 1, eur: 0 } });
  });
});
