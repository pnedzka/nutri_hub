import { describe, expect, it } from 'vitest';
import { badge, cleanQuery, contractLink, historyReason, quantity, supplierQuestions, parseCompactLine, searchHeadline, needingReason, productIds, reasons, regStatus, regulatoryNote, sourceLine, supplementsOnly, ticketBadge, ticketQuery, warns, type ProductRegulatory, type RegItem } from './regulatory';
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
    expect(badge(nad)).toEqual({ label: 'Conditional: supplements only', tone: 'amber' });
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

describe('Check tab', () => {
  it('no entry is not "allowed"', () => {
    expect(searchHeadline([]).label).toBe('No entry found');
    expect(searchHeadline([{ status: 'allowed', source: 'eu_catalogue', direct: false }]).label).toBe('No entry found');
  });
  it('the worst direct entry decides, and a Polish-only ban says Poland', () => {
    expect(searchHeadline([{ status: 'allowed', source: 'eu_catalogue', direct: true }, { status: 'forbidden', source: 'pl_national', direct: true }]).label).toBe('Not allowed in Poland');
    expect(searchHeadline([{ status: 'forbidden', source: 'eu_catalogue', direct: true }, { status: 'forbidden', source: 'pl_national', direct: true }]).label).toBe('Not allowed in EU');
    expect(searchHeadline([{ status: 'pending', source: 'eu_annex3', direct: true }, { status: 'conditional', source: 'eu_catalogue', direct: true }]).label).toBe('Unclear');
  });
  it('reads the compact lines given to Claude', () => {
    expect(parseCompactLine('12 | Kava (Piper methysticum) | forbidden | Prohibited in food in Poland | Poland only')).toEqual({
      id: 12, substance: 'Kava (Piper methysticum)', part: '', status: 'forbidden', note: 'Prohibited in food in Poland', source: 'pl_national',
    });
    expect(parseCompactLine('7 | Ganoderma lucidum | Mycelium | forbidden')).toEqual({ id: 7, substance: 'Ganoderma lucidum', part: 'Mycelium', status: 'forbidden', note: null, source: 'eu' });
    expect(parseCompactLine('nonsense')).toBeNull();
    expect(parseCompactLine('9 | Calcium salts | Substance | forbidden | scope: Calcium salts from egg shells')).toMatchObject({ status: 'forbidden', note: 'Calcium salts from egg shells' });
    expect(parseCompactLine('9 | X | conditional | Max 5 mg | scope: from soya | Poland only')).toMatchObject({ note: 'Max 5 mg', source: 'pl_national' });
  });
  it('an uncertain match to a banned entry is a question, not a ban', () => {
    const r = product({ status: 'pending', items: [item({ substance: 'Calcium salts', part: '', confidence: 0.5 })] });
    expect(reasons(r)).toEqual(['May be Calcium salts, which is not allowed: confirm the form with the supplier.']);
    expect(needingReason('S', [r])).toEqual([]);
  });
  it('the only company that may sell a novel food stays in the reason', () => {
    const r = product({ status: 'conditional', items: [item({ status: 'conditional', source: 'eu_union_list', substance: 'NMN', part: '', note: 'Food supplements; only Effepharm until 2032' })] });
    expect(reasons(r)[0]).toContain('only Effepharm');
  });
  it('cleans the search text', () => {
    expect(cleanQuery('  green   tea ')).toBe('green tea');
    expect(cleanQuery(5)).toBe('');
    expect(cleanQuery('x'.repeat(150))).toHaveLength(100);
  });
  it('a product banned only by the Polish list says Poland', () => {
    expect(badge({ status: 'forbidden', items: [{ substance: 'Kava', part: '', status: 'forbidden', note: null, source: 'pl_national', confidence: null, reason: null }] }).label).toBe('Not allowed in Poland');
  });
});

describe('BID BUY ticket check', () => {
  it('sends Claude the product and every detail, saying which are missing', () => {
    expect(ticketQuery('Ashwagandha extract', { latinName: ' Withania somnifera ', plantPart: 'root', standardisation: null })).toBe(
      'Product (as the trader named it): Ashwagandha extract\nLatin name: Withania somnifera\nPart of the plant or organism: root\nStandardisation, form or process: not given',
    );
  });
  it('labels the check, and a missing one as not checked', () => {
    expect(ticketBadge('forbidden')).toEqual({ label: 'Not allowed', tone: 'red' });
    expect(ticketBadge('pending').label).toBe('Unclear');
    expect(ticketBadge(null)).toEqual({ label: 'Not checked', tone: 'gray' });
  });
});

describe('product card (17.12.2026)', () => {
  it('opens an Intranet contract itself and an old one in Archive', () => {
    expect(contractLink({ id: '40-S-MK-2026', inHub: true })).toBe('/contracts/40-S-MK-2026');
    expect(contractLink({ id: '19-S-KK-2026', inHub: false })).toBe('/contracts/archive/19-S-KK-2026');
  });

  it('shows quantities in kg, from a tonne in t', () => {
    expect(quantity(87.5)).toBe('87.5 kg');
    expect(quantity(150)).toBe('150 kg');
    expect(quantity(1800)).toBe('1.8 t');
    expect(quantity(7200)).toBe('7.2 t');
    expect(quantity(null)).toBe('');
    expect(quantity(0)).toBe('');
  });
});

describe('supplier questions (17.12.2026)', () => {
  it('numbers the questions under a heading and skips empty ones', () => {
    expect(supplierQuestions(['Latin name?', ' ', 'Part used?'], 'Ashwagandha 10:1')).toBe('Questions about Ashwagandha 10:1:\n1. Latin name?\n2. Part used?');
    expect(supplierQuestions(['Latin name?'])).toBe('Questions:\n1. Latin name?');
    expect(supplierQuestions([])).toBe('');
  });
});

describe('status history (17.12.2026)', () => {
  it('says why with the worst entry, else the note', () => {
    expect(historyReason({ status: 'forbidden', items: [item({ substance: 'Cordyceps militaris', part: 'Mycelium', status: 'forbidden' })], note: 'x' })).toContain('Cordyceps militaris');
    expect(historyReason({ status: 'pending', items: [], note: 'Confirm the part.' })).toBe('Confirm the part.');
    expect(historyReason({ status: 'not_applicable', items: [], note: null })).toBe('Not a novel food (regular food ingredient).');
  });
});
