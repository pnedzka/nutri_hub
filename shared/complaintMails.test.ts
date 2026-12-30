import { describe, expect, it } from 'vitest';
import { fieldNames, mailStatus, mailSuggestions, mailValue, type ComplaintMail } from './complaintMails.js';
import type { Complaint } from './complaintsApi.js';

const p = (name: string) => ({ email: `${name.toLowerCase()}@example.com`, name });
const complaint = (patch: Partial<Complaint> = {}): Complaint => ({
  id: 'C-2026-001', status: 'open', type: 'quality', salesContractId: '64-S-TT-2026', purchaseContractId: '', clientName: 'Acme Foods GmbH',
  supplierName: '', productName: 'Whey', handler: p('Hana'), createdAt: '2026-11-16T10:00:00Z', updatedAt: '2026-11-16T10:00:00Z', description: 'Lumps.',
  trader: null, purchaseOwner: null, createdBy: p('Hana'), outcome: null, settlement: null, resolutionNotes: '', resolvedAt: null, legacyId: null,
  batchNumber: 'LOT-1', quantityKg: 500, clientResponseDue: null, supplierRef: '', supplierReportedOn: null, clientClaimed: null, clientAgreed: null,
  clientCurrency: 'EUR', supplierClaimed: null, supplierAccepted: null, supplierCurrency: 'EUR', files: [], events: [], ...patch,
});
const mail = (patch: Partial<ComplaintMail> = {}): ComplaintMail => ({
  id: 1, party: 'client', matchedBy: 'number', fromName: '', subject: 'Re: C-2026-001', sentAt: '2026-11-18T10:00:00Z', attachments: [], summary: 'S.',
  found: {}, filled: [], suggestedStatus: null, ...patch,
});

describe('mailSuggestions', () => {
  it('shows only what differs from the card, from the newest e-mail that names the field', () => {
    const list = mailSuggestions(complaint(), [mail({ id: 2, found: { quantityKg: 400, batchNumber: 'lot-1' } }), mail({ id: 1, found: { quantityKg: 450, clientResponseDue: '2026-11-30' } })]);
    expect(list.map((s) => [s.field, s.mailId, s.value, s.current])).toEqual([
      ['quantityKg', 2, '400 kg', '500 kg'],
      ['clientResponseDue', 1, '30.11.2026', ''],
    ]);
    // Everything else of the card stays as it is.
    expect(list[0].details).toMatchObject({ quantityKg: 400, batchNumber: 'LOT-1' });
  });

  it('takes an amount with its currency, but never changes the currency of the other amount', () => {
    const found = { clientAgreed: 1000, clientCurrency: 'PLN' as const };
    expect(mailSuggestions(complaint(), [mail({ found })])[0].details).toMatchObject({ clientAgreed: 1000, clientCurrency: 'PLN' });
    expect(mailSuggestions(complaint({ clientClaimed: 900 }), [mail({ found })])[0].details).toBeNull();
  });

  it('leaves finished complaints alone', () => {
    expect(mailSuggestions(complaint({ status: 'closed' }), [mail({ found: { quantityKg: 1 } })])).toEqual([]);
  });
});

describe('mailStatus', () => {
  const event = { at: '2026-11-19T10:00:00Z', actorEmail: '', actorName: '', action: 'status', fromStatus: 'open' as const, toStatus: 'investigating' as const, comment: null };
  it('suggests until someone changes the status', () => {
    const mails = [mail({ suggestedStatus: 'resolved' })];
    expect(mailStatus(complaint(), mails, ['investigating', 'resolved'])?.status).toBe('resolved');
    expect(mailStatus(complaint({ events: [event] }), mails, ['investigating', 'resolved'])).toBeNull();
    expect(mailStatus(complaint(), mails, ['investigating'])).toBeNull();
    expect(mailStatus(complaint(), [mail({ id: 2 }), ...mails], ['resolved'])).toBeNull();
  });
});

it('names fields and values as people read them', () => {
  expect(fieldNames(['batchNumber', 'quantityKg', 'nonsense'])).toBe('Batch number, Quantity concerned');
  expect(mailValue('clientClaimed', { clientClaimed: 1250.5, clientCurrency: 'EUR' })).toBe('1 250.50 EUR');
});
