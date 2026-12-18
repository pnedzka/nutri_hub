import { describe, expect, it } from 'vitest';
import type { Contract } from '../../../shared/contractsApi.ts';
import type { PackingList } from '../../../shared/packingList.ts';
import { packingListDocument } from './packingListPdf';

const contract = {
  id: '20-S-TT-2026', type: 'S', status: 'signed', enovaOrder: 'ZK/1/2026',
  data: {
    party: { companyName: 'Acme Foods GmbH', vatId: 'DE123', contactFirstName: 'A', contactLastName: 'B', contactPosition: '', email: 'a@e.com', phone: '1', street: 'Billing 1', postalCode: '10115', city: 'Berlin', country: 'DE' },
    products: [{ name: 'Whey 80%', productId: 11, cnCode: '04041002', notes: '', quantity: 1, unit: 'MT', unitPrice: 4, priceUnit: 'KG' }],
    delivery: { incoterm: 'DAP', byAir: false, street: 'Lager 5', postalCode: '20095', city: 'Hamburg', country: 'DE', dateFrom: '2026-12-01', dateTo: '2026-12-01', instructions: '', contactName: '', contactEmail: '', contactPhone: '' },
    payment: { prepaymentPercent: 100, days: 0, from: 'delivery', factoring: false, notes: '' },
    documents: ['Packing list'],
  },
} as unknown as Contract;

const pl: PackingList = {
  id: 'PL-20-S-TT-2026-1', contractId: contract.id, status: 'draft', version: 1, returnComment: null, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:00:00Z',
  preparedBy: { email: 't@e.com', name: 'Tom Trader', at: '2026-11-30T10:00:00Z' },
  signedBy: null,
  data: {
    shipmentDate: '2026-12-01',
    loading: { name: 'Warehouse', street: 'Magazynowa 1', postalCode: '35-001', city: 'Rzeszów', country: 'PL' },
    consignee: { name: 'Acme Foods GmbH', street: 'Lager 5', postalCode: '20095', city: 'Hamburg', country: 'DE', contact: 'Jan' },
    transport: { mode: 'road', carrier: 'Raben', vehiclePlate: 'RZ 12345', trailerPlate: '', driver: '', documentNo: 'CMR 1', monitoringNo: '' },
    invoiceNo: '', proformaNo: '', customerOrderNo: '',
    pallets: { count: 2, lengthCm: 120, widthCm: 80, heightCm: 150, weightKg: 50 },
    marks: '', notes: '',
    lines: [{ contractLine: 0, name: 'Whey 80%', cnCode: '04041002', origin: 'NL', batch: 'B1', productionDate: '', bestBefore: '', packageType: 'bag', packages: 40, netPerPackageKg: 25, piecesPerPackage: NaN, grossKg: 1010 }],
  },
};

describe('packingListDocument', () => {
  it('has the exporter with EORI, the consignee by name, Incoterms with the place and the weights', () => {
    const doc = packingListDocument(contract, pl, {});
    const text = JSON.stringify(doc.content);
    expect(doc.watermark).toBeTruthy();
    expect(text).toContain('PACKING LIST');
    expect(text).toContain('EORI PL8133925741000000');
    expect(text).toContain('CONSIGNEE (DELIVERY ADDRESS)');
    expect(text).toContain('DAP Hamburg');
    expect(text).toContain('0404 10 02');
    expect(text).toContain('1 000 kg');
    expect(text).toContain('1 060 kg');
    expect(text).toContain('Intra-Community supply');
  });

  it('prints EXW at the place of loading and no delivery address when the buyer collects (18.12.2026)', () => {
    const pickup = { ...pl, data: { ...pl.data, pickup: true, consignee: { name: 'Acme Foods GmbH', street: '', postalCode: '', city: '', country: '', contact: '' } } };
    const text = JSON.stringify(packingListDocument(contract, pickup, {}).content);
    expect(text).toContain('EXW Rzeszów – Ex Works (collected by the buyer)');
    expect(text).not.toContain('DAP Hamburg');
    expect(text).not.toContain('CONSIGNEE (DELIVERY ADDRESS)');
    expect(text).toContain('Collected by the buyer from the place of loading');
    expect(text).toContain('Collected by the buyer (road (truck))');
  });

  it('drops the draft mark and shows the signer once issued', () => {
    const doc = packingListDocument(contract, { ...pl, status: 'issued', signedBy: { email: 'm@e.com', name: 'Marcin Niećko', title: 'Sales Director', at: '2026-11-30T12:00:00Z' } }, {});
    expect(doc.watermark).toBeUndefined();
    expect(JSON.stringify(doc.content)).toContain('Marcin Niećko – Sales Director');
  });
});
