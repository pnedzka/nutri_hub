import { describe, expect, it } from 'vitest';
import { archiveDocument } from './archivePdf';
import { downloadsArchivePdf } from '../../../shared/contractsArchive.ts';
import type { ArchiveContract } from '../../../shared/contractsArchive.ts';

const contract: ArchiveContract = {
  id: '13-S-TT-2026', type: 'S', status: 'Approved', archived: false, ownerName: 'Tom Trader', companyName: 'Old Client SARL',
  submissionDate: '2026-11-19', currency: 'EUR', amount: 4700, products: 'Xylitol',
  buyer: { companyName: 'Old Client SARL', vatId: 'FR1', street: 'Agropole 1', postalCode: '47931', city: 'Agen', countryCode: 'FR', contactPersonFirstName: 'Helen', contactPersonLastName: 'Smith', contactPersonPosition: '-' },
  lines: [{ productName: 'Xylitol', productGrade: 'Standard', quantity: '1', unit: 'MT', unitPrice: 4.7, priceUnit: 'KG', currency: 'EUR' }],
  delivery: { deliveryBasis: 'DDP', city: 'Estillac', countryCode: 'FR', dateFrom: { seconds: Date.UTC(2026, 10, 25, 12) / 1000 }, instructions: '-' },
  paymentTerms: { paymentType: 'Prepayment', usesFactoring: false, prepaymentDetails: { prepaymentDueDate: '2026-11-23T23:00:00Z' } },
  requiredDocuments: ['COA', 'Invoice'],
  representative: 'Bo Board – Chief Executive Officer',
  signedByRepresentative: true,
  linkedContractId: null, proformaInvoiceNumber: null, vatInvoiceNumber: null, shipmentDate: null, attachments: [],
};

describe('archiveDocument', () => {
  it('lays an old contract out like a contract of the module, from the archive data', () => {
    const text = JSON.stringify(archiveDocument(contract, {}).content);
    expect(text).toContain('SALES CONTRACT');
    expect(text).toContain('No. 13-S-TT-2026');
    expect(text).toContain('Helen Smith');
    expect(text).not.toContain('Helen Smith – -');
    expect(text).toContain('4 700.00 EUR');
    expect(text).toContain('DDP – Delivered Duty Paid');
    expect(text).toContain('25 November 2026');
    expect(text).toContain('COA, Invoice');
    expect(text).toContain('Bo Board – Chief Executive Officer');
    expect(text).toContain('Signed in the intranet');
    expect(text).toContain('General Terms and Conditions of Sale');
  });

  it('names a purchase contract and its supplier', () => {
    const text = JSON.stringify(archiveDocument({ ...contract, type: 'P', lines: [], signedByRepresentative: false }, {}).content);
    expect(text).toContain('PURCHASE CONTRACT');
    expect(text).toContain('Supplier signature');
    expect(text).toContain('No products.');
    expect(text).not.toContain('Signed in the intranet');
  });
});

describe('downloadsArchivePdf', () => {
  it('administrators and Download old contracts as PDF only', () => {
    expect(downloadsArchivePdf({ role: 'admin', apps: [] })).toBe(true);
    expect(downloadsArchivePdf({ role: 'user', apps: ['contracts', 'contracts-archive-pdf'] })).toBe(true);
    expect(downloadsArchivePdf({ role: 'user', apps: ['contracts', 'contracts-archive', 'contracts-view'] })).toBe(false);
  });
});
