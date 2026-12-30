// Job titles chosen from a list (Paweł, 30.12.2026): one choice in the profile also sets the position a trader is
// counted by in Sales performance (break-even, target, commission). Because of that only administrators give or take
// away a title with a commission plan, and nobody changes their own.

import type { IctLevelName } from './salesApi.js';

/** Titles with a commission plan (traders and the Purchase Manager), by the position in Sales performance (reports.ict_levels in the central database). */
export const PLAN_TITLES: Record<IctLevelName, string> = {
  'Junior ICT': 'Junior International Commodity Trader',
  ICT: 'International Commodity Trader',
  'Senior ICT': 'Senior International Commodity Trader',
  'Business Development Manager': 'Business Development Manager',
  'Purchase Manager': 'Purchase Manager',
};

/** The other titles offered; ones already used in Team are added to the list, a new one is typed under "Other". */
export const OTHER_TITLES = [
  'Administration Manager',
  'Administrative Assistant',
  'Chief Executive Officer',
  'Chief Financial Officer',
  'Chief Operating Officer',
  'Chief Sales Officer',
  'Logistics Specialist',
] as const;

const key = (title: string | null | undefined) => (title ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const LEVELS = new Map((Object.entries(PLAN_TITLES) as [IctLevelName, string][]).map(([level, title]) => [key(title), level]));
const KNOWN = new Map([...Object.values(PLAN_TITLES), ...OTHER_TITLES].map((title) => [key(title), title]));

/** The position in Sales performance behind a job title, or null for a title without a commission plan. */
export const levelOfTitle = (title: string | null | undefined): IctLevelName | null => LEVELS.get(key(title)) ?? null;

/** A title from the list in its one spelling ("international commodity trader" → "International Commodity Trader"). */
export const listedTitle = (title: string): string => KNOWN.get(key(title)) ?? title;

/** Titles without a commission plan to choose from: the list and those already used, without repeats, A to Z. */
export function otherTitles(used: readonly (string | null | undefined)[]): string[] {
  const all = new Map<string, string>(OTHER_TITLES.map((title) => [key(title), title]));
  for (const title of used) if (key(title) && !levelOfTitle(title) && !all.has(key(title))) all.set(key(title), title!.trim());
  return [...all.values()].sort((a, b) => a.localeCompare(b, 'en'));
}

/** The title in the e-mail signature: customers do not see "Junior" (Paweł, 30.12.2026). */
export const signatureTitle = (title: string | null | undefined): string => (levelOfTitle(title) === 'Junior ICT' ? PLAN_TITLES.ICT : (title ?? ''));

/** Why this person may not change the title of an existing account, or null. */
export function titleChangeProblem(viewer: { id: string; role: string }, target: { id: string; jobTitle: string | null }, next: string | null): string | null {
  if (viewer.role === 'admin' || key(target.jobTitle) === key(next)) return null;
  if (viewer.id === target.id) return 'Your job title is set by an administrator.';
  if (levelOfTitle(target.jobTitle) || levelOfTitle(next)) return 'Job titles with a commission plan are set by administrators, because targets and commission depend on them.';
  return null;
}
