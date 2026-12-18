import { describe, expect, it } from 'vitest';
import type { Contract } from './contractsApi';
import {
  blocksSaving,
  canCreatePacking,
  cleanPackingList,
  intraEu,
  packingIncoterms,
  lineNetKg,
  newPackingList,
  packagesText,
  packingActions,
  packingTotals,
  shipmentProgress,
  shippedQuantity,
  suggestedGrossKg,
  type PackingLine,
  type PackingList,
  type PackingListData,
} from './packingList';

const contract = {
  id: '20-S-TT-2026',
  type: 'S',
  status: 'signed',
  ownerEmail: 'tom@example.com',
  createdByEmail: 'tom@example.com',
  enovaOrder: 'ZK/1/2026',
  data: {
    party: { companyName: 'Acme Foods GmbH', vatId: 'DE1', contactFirstName: 'Anna', contactLastName: 'S', contactPosition: '', email: 'a@e.com', phone: '1', street: 'Billing 1', postalCode: '10115', city: 'Berlin', country: 'DE' },
    products: [
      { name: 'Whey 80%', productId: 11, cnCode: '04041002', notes: '', quantity: 1, unit: 'MT', unitPrice: 4, priceUnit: 'KG' },
      { name: 'Shaker', productId: null, cnCode: '', notes: '', quantity: 500, unit: 'PCS', unitPrice: 1, priceUnit: 'PCS' },
    ],
    delivery: { incoterm: 'DAP', byAir: false, street: 'Lager 5', postalCode: '20095', city: 'Hamburg', country: 'DE', dateFrom: '2026-12-01', dateTo: '2026-12-10', instructions: '', contactName: 'Jan', contactEmail: '', contactPhone: '+49 1' },
    payment: { prepaymentPercent: 100, days: 0, from: 'delivery', factoring: false, notes: '' },
    documents: ['Invoice', 'Packing list'],
  },
} as unknown as Contract;

const line = (patch: Partial<PackingLine> = {}): PackingLine => ({
  contractLine: 0, name: 'Whey 80%', cnCode: '04041002', origin: 'NL', batch: 'B1', productionDate: '2026-10-01', bestBefore: '2028-10-01',
  packageType: 'bag', packages: 40, netPerPackageKg: 25, piecesPerPackage: NaN, grossKg: 1010, ...patch,
});

const full = (patch: Partial<PackingListData> = {}): PackingListData => ({
  ...newPackingList(contract, {}, [], '2026-11-30'),
  loading: { name: 'Warehouse', street: 'Magazynowa 1', postalCode: '35-001', city: 'Rzeszów', country: 'PL' },
  transport: { mode: 'road', carrier: 'Raben', vehiclePlate: 'RZ 12345', trailerPlate: '', driver: '', documentNo: '', monitoringNo: '' },
  pallets: { count: 2, lengthCm: 120, widthCm: 80, heightCm: 150, weightKg: 50 },
  lines: [line()],
  ...patch,
});

describe('weights', () => {
  it('counts net, the suggested gross and the shipped quantity in the contract unit', () => {
    expect(lineNetKg(line())).toBe(1000);
    expect(suggestedGrossKg(line())).toBe(1010);
    expect(shippedQuantity(line(), 'MT')).toBe(1);
    expect(shippedQuantity(line(), 'KG')).toBe(1000);
    expect(shippedQuantity(line({ packages: 10, piecesPerPackage: 50 }), 'PCS')).toBe(500);
  });

  it('adds the pallets to the gross weight and gives the volume', () => {
    const totals = packingTotals(full());
    expect(totals).toEqual({ packages: 40, netKg: 1000, goodsGrossKg: 1010, grossKg: 1060, volumeM3: 2.88 });
    expect(packingTotals(full({ pallets: { count: 0, lengthCm: 120, widthCm: 80, heightCm: 150, weightKg: 50 } })).grossKg).toBe(1010);
  });
});

describe('newPackingList', () => {
  it('puts the buyer\'s name at the delivery address as the consignee (not the city, as the old intranet did)', () => {
    const pl = newPackingList(contract, {}, [], '2026-11-30');
    expect(pl.consignee).toMatchObject({ name: 'Acme Foods GmbH', street: 'Lager 5', city: 'Hamburg', country: 'DE', contact: 'Jan, +49 1' });
    expect(pl.shipmentDate).toBe('2026-12-01');
  });

  it('leaves out the delivery address when the customer collects from our warehouse (18.12.2026)', () => {
    const pl = newPackingList(contract, {}, [], '2026-11-30', true);
    expect(pl.pickup).toBe(true);
    expect(pl.consignee).toEqual({ name: 'Acme Foods GmbH', street: '', postalCode: '', city: '', country: '', contact: '' });
    const checked = cleanPackingList({ ...full({ pickup: true, consignee: pl.consignee }), transport: { ...full().transport, carrier: '', vehiclePlate: '' } }, contract);
    expect(checked.packingList.pickup).toBe(true);
    expect(checked.problems.filter((p) => p.field.startsWith('consignee') || p.field.startsWith('transport'))).toEqual([]);
    expect(packingIncoterms(checked.packingList, { incoterm: 'DAP', city: 'Hamburg' })).toEqual({ term: 'EXW', place: 'Rzeszów' });
    expect(packingIncoterms(full(), { incoterm: 'DAP', city: 'Hamburg' })).toEqual({ term: 'DAP', place: 'Hamburg' });
  });

  it('prefills what is left to ship, with the remembered packaging and origin', () => {
    const pl = newPackingList(contract, { 11: { packageType: 'drum', netPerPackageKg: 20, origin: 'IE' } }, [], '2026-11-30');
    expect(pl.lines[0]).toMatchObject({ packageType: 'drum', netPerPackageKg: 20, origin: 'IE', packages: 50, grossKg: 1150, cnCode: '04041002' });
    const shipped = { status: 'issued', data: full({ lines: [line({ packages: 30 })] }) } as Pick<PackingList, 'status' | 'data'>;
    const next = newPackingList(contract, {}, [shipped], '2026-11-30');
    expect(next.lines[0].packages).toBe(10);
  });

  it('leaves out products already shipped in full', () => {
    const shipped = { status: 'issued', data: full({ lines: [line()] }) } as Pick<PackingList, 'status' | 'data'>;
    const next = newPackingList(contract, {}, [shipped], '2026-11-30');
    expect(next.lines.map((l) => l.contractLine)).toEqual([1]);
  });
});

describe('cleanPackingList', () => {
  it('accepts a complete packing list', () => {
    expect(cleanPackingList(full(), contract).problems).toEqual([]);
  });

  it('lets a draft be saved without what is needed only to issue it', () => {
    const { problems } = cleanPackingList(full({ lines: [line({ cnCode: '', origin: '', batch: '', grossKg: NaN })], loading: { name: '', street: '', postalCode: '', city: '', country: '' } }), contract);
    expect(problems.map((p) => p.field)).toEqual(expect.arrayContaining(['loading.city', 'lines.0.cnCode', 'lines.0.origin', 'lines.0.batch', 'lines.0.grossKg']));
    expect(blocksSaving(problems)).toEqual([]);
  });

  it('stops a gross weight below the net weight and a shipment far over the contract', () => {
    const { problems } = cleanPackingList(full({ lines: [line({ grossKg: 900 })] }), contract);
    expect(blocksSaving(problems).map((p) => p.field)).toEqual(['lines.0.grossKg']);
    const other = { status: 'issued', data: full() } as Pick<PackingList, 'status' | 'data'>;
    const over = cleanPackingList(full({ lines: [line({ packages: 10, grossKg: 260 })] }), contract, [other]);
    expect(blocksSaving(over.problems)[0].message).toContain('more than the contract');
    const cancelled = { status: 'cancelled', data: full() } as Pick<PackingList, 'status' | 'data'>;
    expect(cleanPackingList(full(), contract, [cancelled]).problems).toEqual([]);
  });

  it('needs the pallet size and weight when there are pallets, and the pieces for products in pieces', () => {
    const { problems } = cleanPackingList(
      full({ pallets: { count: 1, lengthCm: 120, widthCm: 80, heightCm: NaN, weightKg: NaN }, lines: [line({ contractLine: 1, name: 'Shaker', cnCode: '39241000', packages: 5, netPerPackageKg: 10, grossKg: 55 })] }),
      contract,
    );
    expect(problems.map((p) => p.field)).toEqual(expect.arrayContaining(['pallets.weightKg', 'pallets.heightCm', 'lines.0.piecesPerPackage']));
  });

  it('cleans what it gets', () => {
    const { packingList } = cleanPackingList({ ...full(), transport: { mode: 'boat', vehiclePlate: ' rz 1 ' }, lines: [{ ...line(), cnCode: '0404 10 02', origin: 'nl', packages: '40' }] }, contract);
    expect(packingList.transport).toMatchObject({ mode: 'road', vehiclePlate: 'RZ 1' });
    expect(packingList.lines[0]).toMatchObject({ cnCode: '04041002', origin: 'NL', packages: 40 });
  });
});

describe('progress and permissions', () => {
  it('shows what was shipped before and now per contract line', () => {
    const other = { status: 'issued', data: full({ lines: [line({ packages: 20 })] }) } as Pick<PackingList, 'status' | 'data'>;
    const rows = shipmentProgress(contract, [other], full({ lines: [line({ packages: 10 })] }));
    expect(rows[0]).toMatchObject({ ordered: 1, shippedBefore: 0.5, shippedNow: 0.25, unit: 'MT' });
    expect(rows[1]).toMatchObject({ ordered: 500, shippedBefore: 0, shippedNow: 0 });
  });

  const trader = { email: 'tom@example.com', isContractAdmin: false, canSignPacking: false };
  const signer = { email: 'marcin@example.com', isContractAdmin: false, canSignPacking: true };
  const otherTrader = { email: 'eve@example.com', isContractAdmin: false, canSignPacking: false };

  it('the trader prepares and sends, the signer signs or returns', () => {
    expect(canCreatePacking(contract, trader)).toBe(true);
    expect(canCreatePacking(contract, otherTrader)).toBe(false);
    expect(canCreatePacking({ ...contract, type: 'P' }, trader)).toBe(false);
    expect(canCreatePacking({ ...contract, status: 'admin_review' }, trader)).toBe(false);
    expect(packingActions({ status: 'draft' }, contract, trader)).toEqual(['edit', 'submit', 'cancel']);
    expect(packingActions({ status: 'signature' }, contract, signer)).toEqual(['sign', 'return', 'cancel']);
    expect(packingActions({ status: 'signature' }, contract, trader)).toEqual(['edit', 'cancel']);
    expect(packingActions({ status: 'issued' }, contract, otherTrader)).toEqual([]);
    expect(packingActions({ status: 'cancelled' }, contract, signer)).toEqual([]);
  });

  it('tells an intra-EU shipment and writes packages', () => {
    expect(intraEu({ consignee: { ...full().consignee, country: 'DE' } })).toBe(true);
    expect(intraEu({ consignee: { ...full().consignee, country: 'PL' } })).toBe(false);
    expect(packagesText(1, 'bigbag')).toBe('1 big bag');
    expect(packagesText(40, 'bag')).toBe('40 bags');
  });
});

describe('Prepare packing lists (contracts-packing)', () => {
  it('prepares and corrects packing lists of any accepted sales contract, but does not sign', () => {
    const logistics = { email: 'lou@example.com', isContractAdmin: false, canSignPacking: false, preparesAll: true };
    expect(canCreatePacking(contract, logistics)).toBe(true);
    expect(canCreatePacking({ ...contract, type: 'P' }, logistics)).toBe(false);
    expect(packingActions({ status: 'signature' }, contract, logistics)).toEqual(['edit', 'cancel']);
  });
});
