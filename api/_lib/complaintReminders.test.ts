import { describe, expect, it } from 'vitest';
import type { Complaint } from '../../shared/complaintsApi.js';
import { isActionKind } from '../../shared/notifications.js';
import { complaintReminder, planReminders, waitingOn } from './complaintReminders.js';

const p = (name: string) => ({ email: `${name.toLowerCase()}@example.com`, name });
const [HANDLER, TRADER, BUYER, ADMIN, OTHER] = ['Hana', 'Tom', 'Pat', 'Ada', 'Olek'].map(p);

const complaint = (patch: Partial<Complaint> = {}): Complaint => ({
  id: 'C-2026-001', status: 'open', type: 'quality', salesContractId: '64-S-TT-2026', purchaseContractId: '',
  clientName: 'Acme Foods GmbH', supplierName: '', productName: 'Whey', handler: HANDLER,
  createdAt: '2026-11-16T10:00:00Z', updatedAt: '2026-11-16T10:00:00Z', description: 'Lumps in two big bags.',
  trader: TRADER, purchaseOwner: BUYER, createdBy: HANDLER, outcome: null, settlement: null, resolutionNotes: '', resolvedAt: null,
  legacyId: null, batchNumber: '', quantityKg: null, clientResponseDue: null, supplierRef: '', supplierReportedOn: null,
  clientClaimed: null, clientAgreed: null, clientCurrency: 'EUR', supplierClaimed: null, supplierAccepted: null, supplierCurrency: 'EUR',
  files: [], events: [], ...patch,
});

// 16.11.2026 is a Monday.
describe('waitingOn', () => {
  it('waits 5 working days without a change', () => {
    expect(waitingOn(complaint(), '2026-11-20')).toBeNull();
    expect(waitingOn(complaint(), '2026-11-23')).toEqual({ overdue: null, quiet: 5, resolved: false });
  });

  it('counts a missed answer to the client from the next day, also when something happens in the complaint', () => {
    const c = complaint({ clientResponseDue: '2026-11-17' });
    expect(waitingOn(c, '2026-11-17')).toBeNull();
    expect(waitingOn(c, '2026-11-18')).toEqual({ overdue: '2026-11-17', quiet: 2, resolved: false });
  });

  it('reminds to close a resolved one, without the date for the client, and leaves closed and cancelled ones alone', () => {
    const due = { clientResponseDue: '2026-11-17' };
    expect(waitingOn(complaint({ ...due, status: 'resolved' }), '2026-11-18')).toBeNull();
    expect(waitingOn(complaint({ ...due, status: 'resolved' }), '2026-11-23')).toEqual({ overdue: null, quiet: 5, resolved: true });
    expect(waitingOn(complaint({ ...due, status: 'closed' }), '2026-12-23')).toBeNull();
    expect(waitingOn(complaint({ ...due, status: 'cancelled' }), '2026-12-23')).toBeNull();
  });
});

describe('complaintReminder', () => {
  it('comes again after 5 working days, not every day', () => {
    const last = '2026-11-23T06:00:00Z';
    expect(complaintReminder(complaint(), null, '2026-11-23')).not.toBeNull();
    expect(complaintReminder(complaint(), last, '2026-11-24')).toBeNull();
    expect(complaintReminder(complaint(), last, '2026-11-27')).toBeNull();
    expect(complaintReminder(complaint(), last, '2026-11-30')?.quiet).toBe(10);
  });

  it('does not hold back a deadline that passed after the last reminder', () => {
    const c = complaint({ clientResponseDue: '2026-11-24' });
    expect(complaintReminder(c, '2026-11-23T06:00:00Z', '2026-11-25')?.overdue).toBe('2026-11-24');
    expect(complaintReminder(c, '2026-11-25T06:00:00Z', '2026-11-26')).toBeNull();
  });
});

describe('planReminders', () => {
  const people = [HANDLER, TRADER, BUYER, ADMIN, OTHER].map((x, i) => ({ id: String(i + 1), ...x, canSee: true }));
  const reason = { overdue: '2026-11-17', quiet: 6, resolved: false };

  it('gives the handler a to-do and the others concerned an update, all with an e-mail', () => {
    const [mine, others, ...more] = planReminders(complaint(), reason, people, [ADMIN.email.toUpperCase()]);
    expect(more).toEqual([]);
    expect(mine.to.map((r) => r.name)).toEqual(['Hana']);
    expect(isActionKind(mine.kind)).toBe(true);
    expect(mine.email?.todo).toContain('ustaw nowy termin');
    expect(others.to.map((r) => r.name)).toEqual(['Tom', 'Pat', 'Ada']);
    expect(isActionKind(others.kind)).toBe(false);
    expect(others.email?.todo).toBeNull();
    expect(others.email?.lead).toContain('minął 17.11.2026');
    expect(others.email?.lead).toContain('Od 6 dni roboczych');
    expect(others.subject).toBe('complaint:C-2026-001');
  });

  it('gives administration the to-do when the handler has no access any more', () => {
    const [mine, others] = planReminders(complaint(), reason, people.map((x) => ({ ...x, canSee: x.name !== 'Hana' })), [ADMIN.email]);
    expect(mine.to.map((r) => r.name)).toEqual(['Ada']);
    expect(others.to.map((r) => r.name)).toEqual(['Tom', 'Pat']);
  });

  it('asks to close a resolved complaint', () => {
    const [mine] = planReminders(complaint({ status: 'resolved' }), { overdue: null, quiet: 5, resolved: true }, people, []);
    expect(mine.title).toBe('Complaint C-2026-001 is resolved but not closed');
    expect(mine.email?.todo).toContain('Closed');
  });
});
