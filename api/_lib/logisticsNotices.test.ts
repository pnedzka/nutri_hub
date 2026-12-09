import { describe, expect, it } from 'vitest';
import { contractReminder, workingDaysSince } from './contractReminders';
import { logisticsNotice } from './logisticsNotices';

const sale = { id: 'S/2026/112', type: 'S' as const, companyName: 'Acme Foods' };

describe('logisticsNotice', () => {
  it('a signed contract is a new delivery to plan', () => {
    expect(logisticsNotice(sale, 'sign', 'signature')?.title).toBe('New delivery to plan: S/2026/112');
    expect(logisticsNotice({ ...sale, type: 'P' }, 'sign', 'board')?.title).toMatch(/incoming delivery/);
  });

  it('changes and cancellations count only after signing', () => {
    expect(logisticsNotice(sale, 'reopen', 'signed')?.kind).toBe('contracts.logistics.changed');
    expect(logisticsNotice(sale, 'edit_other', 'client_signed')?.kind).toBe('contracts.logistics.changed');
    expect(logisticsNotice(sale, 'cancel', 'client_signed')?.kind).toBe('contracts.logistics.cancelled');
    expect(logisticsNotice(sale, 'cancel', 'admin_review')).toBeNull();
    expect(logisticsNotice(sale, 'reopen', 'signature')).toBeNull();
    expect(logisticsNotice(sale, 'accept', 'admin_review')).toBeNull();
    expect(logisticsNotice(sale, 'create', null)).toBeNull();
  });
});

describe('contract reminders (K8/K9)', () => {
  it('counts working days in Poland, without weekends and holidays', () => {
    // Friday 4.12.2026 evening (UTC) → Monday 7.12 and Tuesday 8.12.
    expect(workingDaysSince('2026-12-04T20:00:00Z', '2026-12-08')).toBe(2);
    expect(workingDaysSince('2026-12-08T09:00:00Z', '2026-12-08')).toBe(0);
    // 24.12 → 28.12: 25 and 26 are holidays, 27 is Sunday.
    expect(workingDaysSince('2026-12-24T09:00:00Z', '2026-12-28')).toBe(1);
  });

  it('reminds after the first threshold and then every 3 working days', () => {
    const c = { id: 'S/2026/1', status: 'admin_review' as const, boardRequired: false, companyName: 'Acme' };
    expect(contractReminder(c, 1)).toBeNull();
    expect(contractReminder(c, 2)?.target).toBe('administration');
    expect(contractReminder(c, 3)).toBeNull();
    expect(contractReminder(c, 5)?.target).toBe('administration');
  });

  it('asks the right people at each step', () => {
    const c = { id: 'S/2026/1', boardRequired: false, companyName: 'Acme' };
    expect(contractReminder({ ...c, status: 'signature' }, 2)?.title).toMatch(/signature/);
    expect(contractReminder({ ...c, status: 'signature', boardRequired: true }, 2)?.title).toMatch(/approval/);
    expect(contractReminder({ ...c, status: 'board' }, 2)?.target).toBe('board');
    expect(contractReminder({ ...c, status: 'returned' }, 3)?.target).toBe('trader');
    expect(contractReminder({ ...c, status: 'signed' }, 5)?.mailTitle).toMatch(/skanu/);
    expect(contractReminder({ ...c, status: 'client_signed' }, 5)).toBeNull();
    expect(contractReminder({ ...c, status: 'cancelled' }, 5)).toBeNull();
  });
});
