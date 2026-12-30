// The notice about new law and changes of the EU novel food catalogue (30.12.2026, Paweł: "Oceny i pilnowanie
// przepisów"): administrators and the Purchase Manager get one bell and one e-mail with our products concerned.
// Pure, tested in regulatoryNews.test.ts; api/_lib/regulatory.ts reads the data and sends.

import { lawBase, type LawEffect, type LawProduct, type RegulatoryLaw, type RegStatus } from '../../shared/regulatory.js';
import type { Notice } from './notifications.js';

/** A change of the EU catalogue or Union list data (raw.nf_changes) with our products matched to the entry. */
export interface CatalogueChange {
  id: number;
  name: string;
  products: LawProduct[];
}

const EFFECT_PL: Record<LawEffect, string> = {
  banned: 'zakaz', restricted: 'ograniczenie', under_scrutiny: 'pod obserwacją UE', authorised: 'dopuszczone warunkowo', removed: 'zniesione', other: 'inna zmiana',
};
const STATUS_PL: Record<RegStatus, string> = {
  forbidden: 'niedozwolony', pending: 'do wyjaśnienia', conditional: 'warunkowo', unchecked: 'niesprawdzony', allowed: 'dozwolony', not_applicable: 'dozwolony',
};
const BASE_PL: Record<string, string> = {
  '32006R1925': 'zał. III rozp. 1925/2006', '32017R2470': 'lista unijna novel food', 'DU/2024/420': 'polska lista zakazów',
};

/** Worth a message: it touches our products, or it is a ban list (Annex III, Poland), or something was lifted. */
export const worthTelling = (a: RegulatoryLaw) =>
  a.products.length > 0 || a.needsCheck || (a.baseAct !== '32017R2470' && a.substances.some((s) => s.effect !== 'other'));

const list = (items: string[], max: number) => items.slice(0, max).join(', ') + (items.length > max ? ` i jeszcze ${items.length - max}` : '');
const productsPl = (products: LawProduct[]) =>
  products.length ? `nasze towary: ${list(products.map((p) => `${p.product} (${STATUS_PL[p.status]})`), 8)}` : 'nie dotyczy naszych towarów';
const datePl = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.');

/** One notice for everything new, or null when nothing concerns us. */
export function newsNotice(acts: RegulatoryLaw[], changes: CatalogueChange[]): Omit<Notice, 'to'> | null {
  const laws = acts.filter(worthTelling);
  const entries = changes.filter((c) => c.products.length > 0);
  if (!laws.length && !entries.length) return null;
  const products = [...new Map([...laws, ...entries].flatMap((x) => x.products).map((p) => [p.productId, p])).values()];
  const names = products.map((p) => p.product);
  const count = `${products.length} of our products concerned`;
  const details: [string, string][] = [
    ...laws.map((a): [string, string] => [
      a.name,
      [
        BASE_PL[a.baseAct] ?? a.baseAct,
        a.effectiveFrom && `od ${datePl(a.effectiveFrom)}`,
        list(a.substances.filter((s) => s.effect !== 'other').map((s) => `${s.name}: ${EFFECT_PL[s.effect] ?? s.effect}`), 5),
        a.needsCheck && 'coś zniesiono albo uchylono, sprawdź nasze wpisy',
        productsPl(a.products),
      ].filter(Boolean).join('; '),
    ]),
    ...entries.map((c): [string, string] => [c.name, `zmiana w katalogu UE; ${productsPl(c.products)}`]),
  ];
  return {
    module: 'regulatory',
    kind: 'regulatory.news',
    actorId: null,
    title: laws.length ? `New food law: ${laws.length === 1 ? laws[0].name : `${laws.length} acts`}, ${count}` : `EU novel food catalogue changed, ${count}`,
    body: [
      laws.length > 0 && [...new Set(laws.map((a) => lawBase(a.baseAct)))].join(', '),
      names.length > 0 && names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : ''),
    ].filter(Boolean).join(' · ') || null,
    link: '/regulatory/changes',
    email: {
      module: 'Regulatory status',
      title: 'Zmiany w przepisach żywnościowych',
      lead: products.length ? `Zmieniły się przepisy, które dotyczą naszych towarów (${products.length}).` : 'Zmieniły się przepisy, które śledzimy. Nie dotyczą dziś żadnego naszego towaru.',
      todo: products.length ? 'Sprawdź te towary przed kolejną ofertą lub zakupem. Akt odczytał automat, więc przy ważnej decyzji zajrzyj do jego treści.' : null,
      details,
      button: 'Zobacz zmiany',
    },
  };
}
