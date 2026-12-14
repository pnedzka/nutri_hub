import { describe, expect, it } from 'vitest';
import { badge, needingReason, productIds, reasons, regStatus, regulatoryNote, sourceLine, supplementsOnly, warns, type ProductRegulatory, type RegItem } from './regulatory';
import { seesRegulatory } from './access';

const item = (patch: Partial<RegItem>): RegItem => ({
  substance: 'Cordyceps militaris', part: 'Mycelium and fruiting body', status: 'forbidden', note: null, source: 'eu_catalogue', confidence: 0.9, reason: null, ...patch,
});
const product = (patch: Partial<ProductRegulatory>): ProductRegulatory => ({
  productId: 1, product: 'Cordyceps Extract 18:1', status: 'forbidden', items: [item({})], note: null, checkedAt: '2026-12-11T15:00:00Z', ...patch,
});

describe('regulatory status', () => {
  it('reads unknown statuses as not checked', () => {
    expect(regStatus('forbidden')).toBe('forbidden');
    expect(regStatus('nonsense')).toBe('unchecked');
    expect(regStatus(null)).toBe('unchecked');
  });

  it('labels the badge as in the mockups', () => {
    expect(badge(product({}))).toEqual({ label: 'Not allowed in EU', tone: 'red' });
    const nad = product({ product: 'NAD+', status: 'conditional', items: [item({ substance: 'NAD+', part: '', status: 'conditional', note: 'Not novel only in food supplements' })] });
    expect(supplementsOnly(nad)).toBe(true);
    expect(badge(nad)).toEqual({ label: 'Supplements only', tone: 'amber' });
    expect(badge(product({ status: 'conditional', items: [item({ status: 'conditional', note: 'EGCG < 800 mg/day', source: 'manual' })] })).label).toBe('Conditional');
    expect(badge(product({ status: 'not_applicable', items: [] })).label).toBe('Allowed');
    expect(badge(product({ status: 'unchecked', items: [] })).tone).toBe('gray');
  });

  it('warns only about forbidden, conditional and unclear products', () => {
    expect(warns(product({}))).toBe(true);
    expect(warns(product({ status: 'pending' }))).toBe(true);
    expect(warns(product({ status: 'allowed' }))).toBe(false);
    expect(warns(product({ status: 'unchecked' }))).toBe(false);
  });

  it('explains the worst item first', () => {
    const r = product({ items: [item({ substance: 'Ophiocordyceps sinensis', status: 'conditional', note: 'Not novel only in food supplements' }), item({})] });
    expect(reasons(r)[0]).toBe('Cordyceps militaris (mycelium and fruiting body) is a novel food not authorised in the EU.');
    expect(reasons(r)[1]).toContain('allowed only in food supplements');
    expect(reasons(product({ items: [item({ source: 'manual', substance: 'Yohimbe bark', part: '', note: 'Banned in food' })] }))[0]).toBe('Yohimbe bark: banned or restricted in the EU (Banned in food).');
  });

  it('names the source and the date of the check', () => {
    expect(sourceLine(product({}))).toBe('EU Novel Food status Catalogue · checked 11 Dec 2026');
  });

  it('needs a reason only in sales contracts with a forbidden product', () => {
    const list = [product({}), product({ productId: 2, product: 'NAD+', status: 'conditional' })];
    expect(needingReason('P', list)).toEqual([]);
    expect(needingReason('S', list).map((r) => r.productId)).toEqual([1]);
    expect(regulatoryNote('S', [list[1]], undefined)).toBeNull();
    expect(regulatoryNote('P', list, undefined)).toBeNull();
    expect(regulatoryNote('S', list, '  ')).toBe('missing');
    expect(regulatoryNote('S', list, ' Export to the USA ')).toEqual({
      products: [{ productId: 1, name: 'Cordyceps Extract 18:1', why: 'Cordyceps militaris (mycelium and fruiting body) is a novel food not authorised in the EU.' }],
      reason: 'Export to the USA',
    });
  });

  it('takes the catalogue products of the lines once', () => {
    expect(productIds([{ productId: 3 }, { productId: null }, { productId: 3 }, { productId: 7 }])).toEqual([3, 7]);
  });

  it('is open to everyone who works with products', () => {
    expect(seesRegulatory({ role: 'admin', apps: [] })).toBe(true);
    expect(seesRegulatory({ role: 'user', apps: ['contracts'] })).toBe(true);
    expect(seesRegulatory({ role: 'user', apps: ['purchase'] })).toBe(true);
    expect(seesRegulatory({ role: 'user', apps: ['news', 'leave'] })).toBe(false);
  });
});
