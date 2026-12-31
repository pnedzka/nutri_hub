import { describe, expect, it } from 'vitest';
import { NO_FILTERS, activeFilters, areasOf, languageOptions, matchesFilters, readFilters, readLanguage, writeFilters, type FilteredCard } from './recruitmentFilters.ts';

const card = (over: Partial<FilteredCard> = {}): FilteredCard => ({
  status: 'new', positionId: 'p1', languages: ['angielski C1', 'niemiecki podstawowy', 'polski (ojczysty)'], yearsExperience: 3, location: 'Rzeszów, podkarpackie', rating: null,
  source: 'join', receivedAt: '2026-12-01T08:00:00Z', lastReceivedAt: null, fileCount: 1, futureConsent: false, applications: 1, ...over,
});
const now = new Date('2026-12-30T12:00:00Z');
const matches = (c: Partial<FilteredCard>, f: Partial<typeof NO_FILTERS>) => matchesFilters(card(c), { ...NO_FILTERS, ...f }, now);

describe('languages as the summaries write them', () => {
  it.each([
    ['angielski C1', 'English', 'C1'],
    ['język angielski - C1', 'English', 'C1'],
    ['angielski – B1–B2', 'English', 'B2'],
    ['angielski B2+', 'English', 'B2'],
    ['angielski C2 (certyfikat Cambridge CAE C', 'English', 'C2'],
    ['angielski średnio zaawansowany', 'English', 'B2'],
    ['angielski - średnio-zaawansowany', 'English', 'B2'],
    ['angielski: poziom średni', 'English', 'B1'],
    ['angielski (biegły)', 'English', 'C1'],
    ['angielski IELTS 6.0', 'English', 'B2'],
    ['angielski (poziom nieokreślony w CV)', 'English', null],
    ['angielski', 'English', null],
    ['English C1', 'English', 'C1'],
    ['polski – ojczysty', 'Polish', 'native'],
    ['polski (w trakcie nauki)', 'Polish', 'A1'],
    ['niderlandzki C2 (ojczysty)', 'Dutch', 'native'],
    ['hiszpański – ograniczona biegłość robocza', 'Spanish', 'B1'],
    ['niemiecki (podstawowy/średni, wg CV)', 'German', 'B1'],
    ['włoski A2 (w trakcie nauki)', 'Italian', 'A2'],
    ['mandaryński (podstawowy)', 'Chinese', 'A2'],
    ['szona C2', 'Szona', 'C2'],
    ['konkani (biegle)', 'Konkani', 'C1'],
  ])('%s', (text, name, level) => {
    expect(readLanguage(text)).toEqual({ name, level });
  });
  it('lists them, the most common first, once per card', () => {
    expect(languageOptions([{ languages: ['angielski C1', 'English C1'] }, { languages: ['niemiecki', 'angielski'] }])).toEqual([{ name: 'English', count: 2 }, { name: 'German', count: 1 }]);
    expect(readLanguage(' ')).toBeNull();
  });
});

it.each([
  ['Rzeszów, podkarpackie (w CV: Czudec)', ['rzeszow']],
  ['Mielec, Polska', ['rzeszow']],
  ['Lublin/Świdnik, lubelskie', ['lublin']],
  ['Tarnogród (podkarpackie/lubelskie)', ['rzeszow', 'lublin']],
  ['Lubliniec, Polska', ['poland']],
  ['Kraków', ['poland']],
  ['Kuwejt (gotowy do pracy w Polsce)', ['abroad']],
  ['Hiszpania; deklaruje przeprowadzkę do Wrocławia', ['abroad']],
  [null, ['unknown']],
])('the place %s', (location, areas) => {
  expect(areasOf(location)).toEqual(areas);
});

describe('matchesFilters', () => {
  it('status: in progress leaves out hired and rejected', () => {
    expect(matches({}, {})).toBe(true);
    expect(matches({ status: 'rejected' }, {})).toBe(false);
    expect(matches({ status: 'rejected' }, { status: 'all' })).toBe(true);
    expect(matches({}, { status: 'interview' })).toBe(false);
  });
  it('position', () => {
    expect(matches({}, { position: 'p1' })).toBe(true);
    expect(matches({}, { position: 'none' })).toBe(false);
    expect(matches({ positionId: null }, { position: 'none' })).toBe(true);
  });
  it('every language, at least at its level; an unknown level only with "any"', () => {
    expect(matches({}, { languages: [{ name: 'English', level: 'B2' }] })).toBe(true);
    expect(matches({}, { languages: [{ name: 'English', level: 'C2' }] })).toBe(false);
    expect(matches({}, { languages: [{ name: 'English', level: 'B2' }, { name: 'German', level: 'B1' }] })).toBe(false);
    expect(matches({}, { languages: [{ name: 'English', level: 'B2' }, { name: 'German', level: null }] })).toBe(true);
    expect(matches({ languages: ['angielski'] }, { languages: [{ name: 'English', level: 'A1' }] })).toBe(false);
    expect(matches({ languages: ['angielski'] }, { languages: [{ name: 'English', level: null }] })).toBe(true);
  });
  it('experience, both ends included; not known = left out', () => {
    expect(matches({}, { minYears: 3, maxYears: 3 })).toBe(true);
    expect(matches({}, { minYears: 5 })).toBe(false);
    expect(matches({ yearsExperience: null }, { maxYears: 5 })).toBe(false);
    expect(matches({ yearsExperience: 0 }, { maxYears: 1 })).toBe(true);
  });
  it('place, rating, source, date and the yes/no filters', () => {
    expect(matches({}, { area: 'rzeszow' })).toBe(true);
    expect(matches({}, { area: 'lublin' })).toBe(false);
    expect(matches({ rating: 4 }, { ratings: ['yes'] })).toBe(true);
    expect(matches({ rating: 2 }, { ratings: ['no'] })).toBe(true);
    expect(matches({ rating: 3 }, { ratings: ['yes'] })).toBe(false);
    expect(matches({}, { ratings: ['no'] })).toBe(false);
    expect(matches({}, { ratings: ['none'] })).toBe(true);
    expect(matches({ rating: 3 }, { ratings: ['yes', 'maybe'] })).toBe(true);
    expect(matches({ rating: 1 }, { ratings: ['yes', 'maybe'] })).toBe(false);
    expect(matches({}, { source: 'pracuj' })).toBe(false);
    expect(matches({}, { days: 7 })).toBe(false);
    expect(matches({ lastReceivedAt: '2026-12-29T08:00:00Z' }, { days: 7 })).toBe(true);
    expect(matches({ fileCount: 0 }, { flags: ['cv'] })).toBe(false);
    expect(matches({ futureConsent: true }, { flags: ['cv', 'consent'] })).toBe(true);
    expect(matches({}, { flags: ['again'] })).toBe(false);
  });
});

describe('the address', () => {
  const f = { ...NO_FILTERS, status: 'all' as const, position: 'p1', languages: [{ name: 'English', level: 'B2' as const }, { name: 'German', level: null }], minYears: 2, maxYears: 5, area: 'lublin' as const, ratings: ['maybe' as const, 'none' as const], source: 'pracuj' as const, days: 30, flags: ['cv' as const, 'again' as const] };
  it('keeps every filter and the rest of the address', () => {
    const params = writeFilters(new URLSearchParams('q=anna&sort=name'), f);
    expect(params.get('q')).toBe('anna');
    expect(readFilters(new URLSearchParams(params.toString()))).toEqual(f);
    expect(writeFilters(params, NO_FILTERS).toString()).toBe('q=anna&sort=name');
  });
  it('leaves out what it does not know', () => {
    expect(readFilters(new URLSearchParams('status=x&from=77&area=mars&rating=9&source=x&days=1&only=x&lang='))).toEqual(NO_FILTERS);
    expect(readFilters(new URLSearchParams('lang=English:Z9&lang=English:C1')).languages).toEqual([{ name: 'English', level: null }]);
  });
  it('names the filters that are on; removing one keeps the others', () => {
    const chips = activeFilters(f);
    expect(chips.map((c) => c.label)).toEqual(['English B2 or higher', 'German', '2–5 years of experience', 'Lublin and Lubelskie', 'Pracuj.pl', 'Last 30 days', 'With a CV or other file', 'Applied more than once']);
    expect(chips[0].without.languages).toEqual([{ name: 'German', level: null }]);
    expect(activeFilters(NO_FILTERS)).toEqual([]);
  });
});
