// The filters of the candidate list in Recruitment (30.12.2026, Paweł's request): language with a level, experience,
// place, rating, source, date and a few yes/no ones, on top of the status and the position. Languages, experience and
// the place come from the summary by Claude, which writes them freely ("angielski – C1", "polski (ojczysty)",
// "Rzeszów, podkarpackie"), so they are read here into something that can be compared. Everything is kept in the address.

import { MARKS, MARK_LABELS, STATUSES, foldText, isClosedStatus, lastApplied, markOf, type CandidateListItem, type CandidateSource, type CandidateStatus } from './recruitment.js';

// --- languages ------------------------------------------------------------------------------------------------------

export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'native'] as const;
export type Level = (typeof LEVELS)[number];

export interface SpokenLanguage {
  /** In English, as in the filter; a language not on the list stays as it was written. */
  name: string;
  /** Null when the CV does not say it. */
  level: Level | null;
}

/** How the summaries (in Polish) and people (also in English) begin a language's name → its name in the filter. */
const LANGUAGES: [RegExp, string][] = [
  [/^(angiel|engl)/, 'English'],
  [/^(pols|polish)/, 'Polish'],
  [/^(niemiec|german)/, 'German'],
  [/^(hiszp|spanish)/, 'Spanish'],
  [/^(francus|french)/, 'French'],
  [/^(wlosk|italian)/, 'Italian'],
  [/^(rosyj|russian)/, 'Russian'],
  [/^(ukrain)/, 'Ukrainian'],
  [/^(portugal|portugu)/, 'Portuguese'],
  [/^(niderl|holender|dutch|flamandz)/, 'Dutch'],
  [/^(chins|mandary|mandarin|chinese)/, 'Chinese'],
  [/^(ture|turk)/, 'Turkish'],
  [/^(arab)/, 'Arabic'],
  [/^(czes|czech)/, 'Czech'],
  [/^(slowac|slovak)/, 'Slovak'],
  [/^(bialorus|belarus)/, 'Belarusian'],
  [/^(litew|lithuan)/, 'Lithuanian'],
  [/^(rumun|romanian)/, 'Romanian'],
  [/^(bulgar)/, 'Bulgarian'],
  [/^(wegier|hungar)/, 'Hungarian'],
  [/^(szwedz|swedish)/, 'Swedish'],
  [/^(norwes|norweg)/, 'Norwegian'],
  [/^(dunsk|danish)/, 'Danish'],
  [/^(finsk|finnish)/, 'Finnish'],
  [/^(greck|greek)/, 'Greek'],
  [/^(japon|japan)/, 'Japanese'],
  [/^(korea)/, 'Korean'],
  [/^(wietnam|vietnam)/, 'Vietnamese'],
  [/^(hindi)/, 'Hindi'],
  [/^(pers|farsi)/, 'Persian'],
  [/^(serbsk|serbian)/, 'Serbian'],
  [/^(chorwac|croat)/, 'Croatian'],
];

/** Words used instead of a CEFR level, the first match wins (a range counts as its higher end). */
const LEVEL_WORDS: [RegExp, Level][] = [
  [/ograniczon|limited/, 'B1'],
  [/sredni(o|a)?[\s–—-]*zaawans|upper.intermediate/, 'B2'],
  [/biegl|plynn|fluent|zaawans|advanced|bardzo dobr|very good|pelna prof|full prof/, 'C1'],
  [/robocz|zawodow|profesjonaln|professional|working|biznes|business/, 'B2'],
  [/sredni|intermediate|komunikat|communicat|konwers|convers|dobr|good/, 'B1'],
  [/podstaw|basic|elementar/, 'A2'],
  [/poczatk|beginner|nauki|learning/, 'A1'],
];

export function readLevel(folded: string): Level | null {
  if (/ojczyst|native|dwujezyczn|bilingual|mother/.test(folded)) return 'native';
  const cefr = [...folded.matchAll(/\b([abc][12])\b/g)].map((m) => m[1].toUpperCase()).sort();
  if (cefr.length) return cefr[cefr.length - 1] as Level;
  const ielts = Number(folded.match(/ielts\D{0,3}(\d(?:[.,]\d)?)/)?.[1]?.replace(',', '.'));
  if (ielts) return ielts >= 8.5 ? 'C2' : ielts >= 7 ? 'C1' : ielts >= 5.5 ? 'B2' : 'B1';
  return LEVEL_WORDS.find(([re]) => re.test(folded))?.[1] ?? null;
}

/** "język angielski – C1" → English, C1. Null for an empty text. */
export function readLanguage(text: string): SpokenLanguage | null {
  const written = text.trim().replace(/^(język|jezyk)\s+/i, '');
  const folded = foldText(written);
  const known = LANGUAGES.find(([re]) => re.test(folded));
  // Not on the list: the words before the level ("konkani (biegle)", "szona C2").
  const own = written.split(/\s*[(:–—,/]|\s-|\s+(?=[ABC][12]\b)/)[0].trim().split(/\s+/)[0];
  const name = known?.[1] ?? (own ? own[0].toUpperCase() + own.slice(1).toLowerCase() : '');
  // The level is what follows the name, so a language's name is never read as one.
  return name ? { name, level: readLevel(folded.replace(/^\S+/, '')) } : null;
}

const levelRank = (level: Level | null) => (level ? LEVELS.indexOf(level) : -1);

/** The languages of all cards for the choice, the most common first. */
export function languageOptions(items: readonly Pick<CandidateListItem, 'languages'>[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const c of items) for (const name of new Set(c.languages.map((l) => readLanguage(l)?.name))) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// --- place ----------------------------------------------------------------------------------------------------------

export const AREAS = ['rzeszow', 'lublin', 'poland', 'abroad', 'unknown'] as const;
export type Area = (typeof AREAS)[number];

export const AREA_LABELS: Record<Area, string> = {
  rzeszow: 'Rzeszów and Podkarpackie',
  lublin: 'Lublin and Lubelskie',
  poland: 'Elsewhere in Poland',
  abroad: 'Abroad',
  unknown: 'Not given',
};

const PODKARPACKIE =
  /\brzeszow|podkarpac|\b(mielec|debica|krosno|ropczyce|stalowa wola|lancut|jaslo|jaroslaw|przemysl|sanok|tarnobrzeg|sedziszow malopolski|kolbuszowa|strzyzow|lezajsk|przeworsk|lubaczow|glogow (malopolski|mlp)|nisko|nowa deba|boguchwala|tyczyn|brzozow|ustrzyki)\b/;
const LUBELSKIE = /\blublin(a|ie)?\b|lubelsk|\b(swidnik|chelm|zamosc|pulawy|biala podlaska|krasnik|leczna|lukow|bilgoraj|tomaszow lubelski|hrubieszow|lubartow|radzyn podlaski|janow lubelski)\b/;
const POLAND =
  /\b(polska|poland|woj|wojewodztwo|mazowieckie|malopolskie|slaskie|dolnoslaskie|wielkopolskie|pomorskie|zachodniopomorskie|lodzkie|swietokrzyskie|podlaskie|opolskie|lubuskie|kujawsko|warminsko|warszawa|warsaw|krakow|cracow|wroclaw|poznan|lodz|gdansk|gdynia|sopot|katowice|gliwice|szczecin|bydgoszcz|torun|bialystok|kielce|radom|czestochowa|tarnow|opole|olsztyn|bielsko-biala|zielona gora)\b/;

/**
 * Where a person lives, from "Rzeszów, podkarpackie (w CV: Czudec)". A person near both offices counts in both. A
 * place that names nothing Polish is abroad: the summaries give a country except for well-known Polish towns.
 */
export function areasOf(location: string | null): Area[] {
  if (!location?.trim()) return ['unknown'];
  const t = foldText(location);
  const near: Area[] = [];
  if (PODKARPACKIE.test(t)) near.push('rzeszow');
  if (LUBELSKIE.test(t)) near.push('lublin');
  return near.length ? near : [POLAND.test(t) ? 'poland' : 'abroad'];
}

// --- the filters ----------------------------------------------------------------------------------------------------

export const NO_POSITION = 'none';
export const RATINGS = [...MARKS, 'none'] as const;
export type RatingFilter = (typeof RATINGS)[number];
export const RATING_LABELS: Record<RatingFilter, string> = { ...MARK_LABELS, none: 'Not rated' };
export const DAYS = [7, 14, 30, 90] as const;
/** Years of experience to choose from, for both ends. */
export const YEARS = [1, 2, 3, 5, 10, 15] as const;
export const SOURCES: Record<CandidateSource, string> = { join: 'join@', pracuj: 'Pracuj.pl', manual: 'Added by hand' };
export const FLAGS = ['cv', 'consent', 'again'] as const;
export type Flag = (typeof FLAGS)[number];
export const FLAG_LABELS: Record<Flag, string> = { cv: 'With a CV or other file', consent: 'Consent to future recruitments', again: 'Applied more than once' };
export const MAX_LANGUAGES = 3;

export interface LanguageFilter {
  name: string;
  /** At least this level; null = any, also not given. */
  level: Level | null;
}

export interface CandidateFilters {
  /** 'active' = not hired and not rejected (with the filter No also those rejected with a No, see `inProgress`). */
  status: CandidateStatus | 'active' | 'all';
  /** A position's id, NO_POSITION, or '' for all. */
  position: string;
  /** All of them have to be spoken. */
  languages: LanguageFilter[];
  minYears: number | null;
  maxYears: number | null;
  area: Area | null;
  /** Any of them; empty = all (31.12.2026, Paweł's request: the three signs above the list). */
  ratings: RatingFilter[];
  source: CandidateSource | null;
  /** The latest application came in the last so many days. */
  days: number | null;
  flags: Flag[];
}

export const NO_FILTERS: CandidateFilters = { status: 'active', position: '', languages: [], minYears: null, maxYears: null, area: null, ratings: [], source: null, days: null, flags: [] };

const oneOf = <T>(list: readonly T[], value: unknown): T | null => (list.includes(value as T) ? (value as T) : null);
const numberOf = (list: readonly number[], value: string | null) => (value ? oneOf(list, Number(value)) : null);

/** The filters from the address; anything unknown in it is left out. */
export function readFilters(params: URLSearchParams): CandidateFilters {
  return {
    status: oneOf(['active', 'all', ...STATUSES] as const, params.get('status')) ?? 'active',
    position: params.get('position') ?? '',
    languages: params
      .getAll('lang')
      .map((v) => {
        const [name, level] = v.split(':');
        return { name, level: oneOf(LEVELS, level) };
      })
      .filter((l, i, all) => l.name && all.findIndex((x) => x.name === l.name) === i)
      .slice(0, MAX_LANGUAGES),
    minYears: numberOf(YEARS, params.get('from')),
    maxYears: numberOf(YEARS, params.get('to')),
    area: oneOf(AREAS, params.get('area')),
    ratings: RATINGS.filter((r) => params.getAll('rating').includes(r)),
    source: oneOf(Object.keys(SOURCES) as CandidateSource[], params.get('source')),
    days: numberOf(DAYS, params.get('days')),
    flags: FLAGS.filter((f) => params.getAll('only').includes(f)),
  };
}

/** The address with these filters; the rest of it (search, sort) stays. */
export function writeFilters(params: URLSearchParams, f: CandidateFilters): URLSearchParams {
  const next = new URLSearchParams(params);
  const set = (key: string, value: string | number | null) => (value === null || value === '' ? next.delete(key) : next.set(key, String(value)));
  set('status', f.status === 'active' ? null : f.status);
  set('position', f.position);
  next.delete('lang');
  for (const l of f.languages) next.append('lang', l.level ? `${l.name}:${l.level}` : l.name);
  set('from', f.minYears);
  set('to', f.maxYears);
  set('area', f.area);
  next.delete('rating');
  for (const r of f.ratings) next.append('rating', r);
  set('source', f.source);
  set('days', f.days);
  next.delete('only');
  for (const flag of f.flags) next.append('only', flag);
  return next;
}

export type FilteredCard = Pick<
  CandidateListItem,
  'status' | 'positionId' | 'languages' | 'yearsExperience' | 'location' | 'rating' | 'source' | 'receivedAt' | 'lastReceivedAt' | 'fileCount' | 'futureConsent' | 'applications'
>;

/** A No means Rejected (31.12.2026), so asking for the No in the default list has to show them. */
const inProgress = (c: Pick<FilteredCard, 'status' | 'rating'>, f: CandidateFilters) =>
  !isClosedStatus(c.status) || (c.status === 'rejected' && f.ratings.includes('no') && markOf(c.rating) === 'no');

export function matchesFilters(c: FilteredCard, f: CandidateFilters, now = new Date()): boolean {
  if (f.status === 'active' ? !inProgress(c, f) : f.status !== 'all' && c.status !== f.status) return false;
  if (f.position && (f.position === NO_POSITION ? c.positionId : c.positionId !== f.position)) return false;
  if (f.languages.length) {
    const spoken = c.languages.map(readLanguage);
    if (!f.languages.every((want) => spoken.some((s) => s?.name === want.name && (!want.level || levelRank(s.level) >= levelRank(want.level))))) return false;
  }
  if (f.minYears !== null && (c.yearsExperience === null || c.yearsExperience < f.minYears)) return false;
  if (f.maxYears !== null && (c.yearsExperience === null || c.yearsExperience > f.maxYears)) return false;
  if (f.area && !areasOf(c.location).includes(f.area)) return false;
  if (f.ratings.length && !f.ratings.includes(markOf(c.rating) ?? 'none')) return false;
  if (f.source && c.source !== f.source) return false;
  if (f.days !== null && Date.parse(lastApplied(c)) < now.getTime() - f.days * 86_400_000) return false;
  if (f.flags.includes('cv') && !c.fileCount) return false;
  if (f.flags.includes('consent') && !c.futureConsent) return false;
  if (f.flags.includes('again') && c.applications < 2) return false;
  return true;
}

export const languageLabel = (l: LanguageFilter) => (!l.level ? l.name : l.level === 'native' ? `${l.name}, native` : l.level === 'C2' ? `${l.name} C2 or native` : `${l.name} ${l.level} or higher`);

/** The filters of the panel that are on (the rating is always in view instead), each with the filters left when it is removed (the chips under the panel). */
export function activeFilters(f: CandidateFilters): { key: string; label: string; without: CandidateFilters }[] {
  const out = f.languages.map((l) => ({ key: `lang-${l.name}`, label: languageLabel(l), without: { ...f, languages: f.languages.filter((x) => x !== l) } }));
  const add = (key: string, label: string, change: Partial<CandidateFilters>) => out.push({ key, label, without: { ...f, ...change } });
  if (f.minYears !== null || f.maxYears !== null) {
    const label = f.minYears === null ? `Up to ${f.maxYears} years` : f.maxYears === null ? `${f.minYears}+ years` : `${f.minYears}–${f.maxYears} years`;
    add('years', `${label} of experience`, { minYears: null, maxYears: null });
  }
  if (f.area) add('area', f.area === 'unknown' ? 'Place not given' : AREA_LABELS[f.area], { area: null });
  if (f.source) add('source', SOURCES[f.source], { source: null });
  if (f.days !== null) add('days', `Last ${f.days} days`, { days: null });
  for (const flag of f.flags) add(flag, FLAG_LABELS[flag], { flags: f.flags.filter((x) => x !== flag) });
  return out;
}
