import { describe, expect, it } from 'vitest';
import { complaintStats, type ComplaintRow } from './complaintStats';

const row = (patch: Partial<ComplaintRow> = {}): ComplaintRow => ({
  id: 'C-2026-001', status: 'open', type: 'quality', clientName: 'Acme', supplierName: 'Supplier Ltd', productName: 'Whey', handler: 'Hana', trader: null,
  outcome: null, settlement: null, quantityKg: null, clientResponseDue: null, clientClaimed: null, clientAgreed: null, clientCurrency: 'EUR',
  supplierClaimed: null, supplierAccepted: null, supplierCurrency: 'EUR', createdAt: '2026-11-01T10:00:00Z', resolvedAt: null, ...patch,
});
const now = new Date('2026-12-01T12:00:00Z');

describe('complaintStats', () => {
  it('sums per currency, only what is known, without cancelled complaints', () => {
    const stats = complaintStats(
      [
        row({ clientClaimed: 100.1, clientResponseDue: '2026-11-20' }),
        row({ clientClaimed: 200.2, status: 'closed', resolvedAt: '2026-11-04T22:00:00Z', clientResponseDue: '2026-11-20' }),
        row({ clientClaimed: 50, clientCurrency: 'PLN' }),
        row(),
        row({ status: 'cancelled', clientClaimed: 999 }),
      ],
      null,
      now,
    );
    expect(stats).toMatchObject({
      complaints: 4, stillOpen: 3, answerOverdue: 1, cancelledNotCounted: 1,
      claimedByClients: { total: { EUR: 300.3, PLN: 50 }, complaintsWithThisAmount: 3 },
      daysToResolve: { average: 3.5, complaintsWithDates: 1 },
    });
    expect(stats.acceptedBySuppliers).toBeUndefined();
    expect(stats).not.toHaveProperty('groups');
  });

  it('splits by supplier, the largest first, and by the Polish month', () => {
    const rows = [row({ supplierName: 'Other' }), row({ id: 'C-2026-002' }), row({ id: 'C-2026-003', supplierName: 'SUPPLIER LTD ' }), row({ supplierName: '' })];
    expect(complaintStats(rows, 'supplier', now).groups).toMatchObject([
      { name: 'Supplier Ltd', complaints: 2, numbers: ['C-2026-002', 'C-2026-003'] },
      { name: 'Not given', complaints: 1 },
      { name: 'Other', complaints: 1 },
    ]);
    expect(complaintStats([row({ createdAt: '2026-11-30T23:30:00Z' })], 'month', now).groups).toMatchObject([{ name: '2026-12' }]);
  });
});
