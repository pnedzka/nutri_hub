import { describe, expect, it } from 'vitest';
import {
  answerOverdue,
  allowedActions,
  amount,
  cleanComplaint,
  cleanDetails,
  cleanStatusChange,
  complaintNumber,
  complaintPath,
  contractPath,
  contractTypeOf,
  isStale,
  legacyStatus,
  maySee,
  money,
  nextStatuses,
  normalizeContractId,
  type Complaint,
  type ComplaintEvent,
  type ComplaintStatus,
  type Viewer,
} from './complaintsApi';

const ada = { email: 'ada@np.co', name: 'Ada Admin' };
const tom = { email: 'tom@np.co', name: 'Tom Trader' };
const pia = { email: 'pia@np.co', name: 'Pia Purchase' };
const out = { email: 'other@np.co', name: 'Other' };

const complaint = (patch: Partial<Complaint> = {}) =>
  ({ status: 'open', createdBy: tom, handler: tom, trader: tom, purchaseOwner: pia, ...patch }) as Complaint;

const v = (p: { email: string }, isComplaintAdmin = false): Viewer => ({ email: p.email, isComplaintAdmin });

describe('who sees a complaint', () => {
  it('participants and administration see it, others do not', () => {
    const c = complaint();
    expect(maySee(c, v(tom))).toBe(true);
    expect(maySee(c, v({ email: 'PIA@np.co' }))).toBe(true);
    expect(maySee(c, v(ada, true))).toBe(true);
    expect(maySee(c, v(out))).toBe(false);
    expect(allowedActions(c, v(out))).toEqual([]);
  });
});

describe('what a person may do', () => {
  it('the handler edits and moves the status; others only comment and attach', () => {
    const c = complaint({ createdBy: tom, handler: ada });
    expect(allowedActions(c, v(ada))).toEqual(['comment', 'attach', 'edit', 'status']);
    expect(allowedActions(c, v(pia))).toEqual(['comment', 'attach']);
  });

  it('the person who registered it may cancel it only while open; administration until it is closed', () => {
    expect(allowedActions(complaint(), v(tom))).toContain('cancel');
    expect(allowedActions(complaint({ status: 'investigating' }), v(tom))).not.toContain('cancel');
    expect(allowedActions(complaint({ status: 'resolved' }), v(ada, true))).toContain('cancel');
    expect(allowedActions(complaint({ status: 'closed' }), v(ada, true))).not.toContain('cancel');
  });

  it('only administration assigns the handler', () => {
    expect(allowedActions(complaint(), v(ada, true))).toContain('assign');
    expect(allowedActions(complaint(), v(tom))).not.toContain('assign');
  });

  it('a cancelled complaint can only get comments', () => {
    expect(allowedActions(complaint({ status: 'cancelled' }), v(ada, true))).toEqual(['comment']);
    expect(nextStatuses(complaint({ status: 'cancelled' }), v(ada, true))).toEqual([]);
  });

  it('steps can be skipped and a closed complaint can be reopened', () => {
    expect(nextStatuses(complaint(), v(tom))).toEqual(['investigating', 'with_supplier', 'resolved']);
    expect(nextStatuses(complaint({ status: 'closed' }), v(ada, true))).toEqual(['investigating']);
    expect(nextStatuses(complaint(), v(pia))).toEqual([]);
  });
});

describe('the form', () => {
  it('normalizes contract numbers and checks their type', () => {
    expect(normalizeContractId(' 64-s-db-2026 ')).toBe('64-S-DB-2026');
    expect(contractTypeOf('64-S-DB-2026')).toBe('S');
    expect(contractTypeOf('100-P-DB-2026')).toBe('P');
    expect(contractTypeOf('R/2026/10/015')).toBeNull();
    const { problems } = cleanComplaint({ salesContractId: '100-P-DB-2026', purchaseContractId: '64-S-DB-2026', description: 'Mould under the wrap' });
    expect(problems.map((p) => p.field)).toEqual(['salesContractId', 'purchaseContractId']);
  });

  it('accepts a minimal complaint and keeps a quantity with a comma', () => {
    const { complaint: c, problems } = cleanComplaint({ salesContractId: '64-s-db-2026', description: 'One pallet with mould.', quantityKg: '735,5', type: 'packaging' });
    expect(problems).toEqual([]);
    expect(c).toMatchObject({ salesContractId: '64-S-DB-2026', purchaseContractId: '', type: 'packaging', quantityKg: 735.5, clientResponseDue: null });
  });

  it('needs a description and a numeric quantity', () => {
    const { problems } = cleanComplaint({ salesContractId: '64-S-DB-2026', description: 'short', quantityKg: 'lots' });
    expect(problems.map((p) => p.field)).toEqual(['quantityKg', 'description']);
  });

  it('cleans the handler\'s fields; amounts are optional', () => {
    const { details, problems } = cleanDetails({ clientClaimed: '1 200,50', clientCurrency: 'PLN', supplierCurrency: 'XYZ', supplierReportedOn: '2026-11-20', clientResponseDue: 'soon' });
    expect(problems).toEqual([]);
    expect(details).toMatchObject({ clientClaimed: 1200.5, clientCurrency: 'PLN', supplierCurrency: 'EUR', supplierClaimed: null, supplierReportedOn: '2026-11-20', clientResponseDue: null });
    expect(cleanDetails({ supplierAccepted: 'abc' }).problems[0].field).toBe('supplierAccepted');
  });

  it('a resolved complaint needs its outcome and settlement', () => {
    expect(cleanStatusChange({ to: 'resolved' }).problems.map((p) => p.field)).toEqual(['outcome', 'settlement']);
    expect(cleanStatusChange({ to: 'resolved', outcome: 'accepted', settlement: 'credit_note' }).problems).toEqual([]);
    expect(cleanStatusChange({ to: 'cancelled' }).problems.map((p) => p.field)).toEqual(['to']);
  });
});

describe('helpers', () => {
  it('numbers complaints per year', () => {
    expect(complaintNumber(2026, 7)).toBe('C-2026-007');
  });

  it('reads amounts', () => {
    expect(amount('')).toBeNull();
    expect(amount('12,5')).toBe(12.5);
    expect(amount('-3')).toBeNaN();
    expect(money(1250.5, 'EUR')).toBe('1 250.50 EUR');
  });

  it('flags active complaints without a change for a week', () => {
    const now = new Date('2026-11-25T10:00:00Z');
    expect(isStale({ status: 'open', updatedAt: '2026-11-17T10:00:00Z' }, now)).toBe(true);
    expect(isStale({ status: 'open', updatedAt: '2026-11-20T10:00:00Z' }, now)).toBe(false);
    expect(isStale({ status: 'closed', updatedAt: '2026-01-01T10:00:00Z' }, now)).toBe(false);
  });

  it('maps the old intranet statuses', () => {
    expect(legacyStatus('New')).toBe('open');
    expect(legacyStatus('Closed')).toBe('closed');
    expect(legacyStatus('Awaiting Supplier Decision')).toBe('with_supplier');
  });
});

describe('answerOverdue', () => {
  const now = new Date('2026-12-23T08:00:00Z');
  it('marks a missed date while the complaint is handled, from the day after', () => {
    expect(answerOverdue({ status: 'open', clientResponseDue: '2026-12-22' }, now)).toBe(true);
    expect(answerOverdue({ status: 'open', clientResponseDue: '2026-12-23' }, now)).toBe(false);
    expect(answerOverdue({ status: 'closed', clientResponseDue: '2026-12-01' }, now)).toBe(false);
    expect(answerOverdue({ status: 'open', clientResponseDue: null }, now)).toBe(false);
    expect(answerOverdue({ status: 'open', clientResponseDue: '' }, now)).toBe(false);
  });
});

describe('contractPath', () => {
  const user = (apps: string[], role: 'admin' | 'user' = 'user') => ({ ...tom, role, apps });
  const info = (patch = {}) => ({ id: '64-S-TT-2026', type: 'S' as const, companyName: 'Acme', products: '', ownerName: tom.name, ownerEmail: tom.email, source: 'hub' as const, ...patch });

  it('opens an own contract, and any contract for administrators and people who see all of them', () => {
    expect(contractPath(info(), user(['contracts']))).toBe('/contracts/64-S-TT-2026');
    const other = info({ ownerEmail: out.email, ownerName: out.name });
    expect(contractPath(other, user(['contracts']))).toBeNull();
    expect(contractPath(other, user(['contracts', 'contracts-sign']))).toBe('/contracts/64-S-TT-2026');
    expect(contractPath(other, user(['contracts-view']))).toBe('/contracts/64-S-TT-2026');
    expect(contractPath(other, user([], 'admin'))).toBe('/contracts/64-S-TT-2026');
  });

  it('is empty without Contracts and for an unknown contract', () => {
    expect(contractPath(info(), user(['complaints']))).toBeNull();
    expect(contractPath(null, user([], 'admin'))).toBeNull();
  });

  it('leads to the archive for a contract of the old intranet, for its trader and people with the whole archive', () => {
    const old = info({ source: 'intranet' as const, ownerEmail: '' });
    expect(contractPath(old, user(['contracts']))).toBe('/contracts/archive/64-S-TT-2026');
    expect(contractPath({ ...old, ownerName: out.name }, user(['contracts']))).toBeNull();
    expect(contractPath({ ...old, ownerName: out.name }, user(['contracts', 'contracts-archive']))).toBe('/contracts/archive/64-S-TT-2026');
  });
});

describe('the path of a complaint', () => {
  const moved = (day: number, from: ComplaintStatus, to: ComplaintStatus): ComplaintEvent =>
    ({ at: `2026-12-${String(day).padStart(2, '0')}T09:00:00Z`, actorEmail: ada.email, actorName: ada.name, action: 'status', fromStatus: from, toStatus: to, comment: null });
  const path = (status: ComplaintStatus, events: ComplaintEvent[] = [], patch: Partial<Complaint> = {}) =>
    complaintPath(complaint({ status, createdAt: '2026-12-01T08:00:00Z', handler: ada, supplierName: 'Supplier Ltd', resolvedAt: null, events, ...patch }));
  const states = (steps: ReturnType<typeof path>) => steps.map((s) => s.state).join(' ');

  it('a new complaint waits for its handler since it was registered', () => {
    const steps = path('open');
    expect(states(steps)).toBe('current next next next next');
    expect(steps[0]).toMatchObject({ who: ada.name, at: '2026-12-01T08:00:00Z' });
    expect(steps[2].who).toBe('Supplier Ltd');
  });

  it('names who took each step, whom it waits for, and what was skipped', () => {
    const steps = path('with_supplier', [moved(3, 'open', 'with_supplier')]);
    expect(states(steps)).toBe('done skipped current next next');
    expect(steps[0]).toMatchObject({ who: tom.name, at: '2026-12-01T08:00:00Z' });
    expect(steps[2]).toMatchObject({ who: 'Supplier Ltd', at: '2026-12-03T09:00:00Z' });
    expect(path('with_supplier', [], { supplierName: '' })[2].who).toBe('Supplier');
  });

  it('back from the supplier: that step stays done and investigating counts from the return', () => {
    const steps = path('investigating', [moved(2, 'open', 'investigating'), moved(3, 'investigating', 'with_supplier'), moved(9, 'with_supplier', 'investigating')]);
    expect(states(steps)).toBe('done current done next next');
    expect(steps[1].at).toBe('2026-12-09T09:00:00Z');
  });

  it('reopened: the later steps are ahead again; closed: everything is done', () => {
    const closed = [moved(2, 'open', 'with_supplier'), moved(3, 'with_supplier', 'resolved'), moved(4, 'resolved', 'closed')];
    expect(states(path('closed', closed))).toBe('done skipped done done done');
    expect(states(path('investigating', [...closed, moved(8, 'closed', 'investigating')]))).toBe('done current next next next');
    expect(path('cancelled')).toEqual([]);
  });

  it('a complaint imported as closed does not claim steps or dates the old intranet did not record', () => {
    const imported = { ...moved(1, 'open', 'closed'), action: 'imported', fromStatus: null };
    const steps = path('closed', [imported], { resolvedAt: '2026-12-20T10:00:00Z' });
    expect(states(steps)).toBe('done unknown unknown unknown done');
    expect(steps[4]).toMatchObject({ who: '', at: '2026-12-20T10:00:00Z' });
  });
});
