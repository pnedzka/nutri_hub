import { describe, expect, it } from 'vitest';
import type { RegulatoryLaw } from '../../shared/regulatory';
import { newsNotice, worthTelling } from './regulatoryNews';

const senna = { productId: 1, product: 'Senna Leaf Extract', status: 'forbidden' as const, sold12m: 0 };
const act = (patch: Partial<RegulatoryLaw>): RegulatoryLaw => ({
  id: '32026R2761', name: 'Reg. (EU) 2026/2761', baseAct: '32006R1925', title: null, date: '2026-12-16', effectiveFrom: '2027-01-03', url: null,
  summary: 'Banned.', substances: [{ name: 'Cassia senna', effect: 'banned' }], needsCheck: false, read: true, products: [senna], ...patch,
});

describe('regulatory news', () => {
  it('lists the act, when it applies and our products', () => {
    const n = newsNotice([act({})], [])!;
    expect(n.title).toBe('New food law: Reg. (EU) 2026/2761, 1 of our products concerned');
    expect(n.body).toContain('Senna Leaf Extract');
    expect(n.email!.details![0]).toEqual(['Reg. (EU) 2026/2761', 'zał. III rozp. 1925/2006; od 03.01.2027; Cassia senna: zakaz; nasze towary: Senna Leaf Extract (niedozwolony)']);
    expect(n.link).toBe('/regulatory/changes');
  });
  it('a new novel food we do not sell stays quiet, a new ban does not', () => {
    const novel = act({ baseAct: '32017R2470', products: [], substances: [{ name: 'X', effect: 'authorised' }] });
    expect(worthTelling(novel)).toBe(false);
    expect(newsNotice([novel], [{ id: 1, name: 'Y', products: [] }])).toBeNull();
    expect(newsNotice([act({ products: [] })], [])!.email!.todo).toBeNull();
    expect(worthTelling(act({ products: [], substances: [{ name: 'Zinc salt', effect: 'other' }] }))).toBe(false);
  });
  it('a lifted ban asks to check our entries', () => {
    expect(newsNotice([act({ needsCheck: true, products: [] })], [])!.email!.details![0][1]).toContain('sprawdź nasze wpisy');
  });
  it('a change of the catalogue names our product once', () => {
    const n = newsNotice([], [{ id: 1, name: 'Senna', products: [senna] }, { id: 2, name: 'Senna 2', products: [senna] }])!;
    expect(n.title).toBe('EU novel food catalogue changed, 1 of our products concerned');
  });
});
