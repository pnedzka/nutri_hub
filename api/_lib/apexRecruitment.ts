// AI Assistant: questions about Recruitment (Paweł 30.12.2026), for the people who open the module (the same rule as
// api/_lib/recruitment.ts: `recruitment`, Recruitment administration, administrators). Read only, through the module's
// own code, so the chat finds the same candidates as the list with its search and filters.
//
// Candidates' data is personal: a result carries the ids of the candidates it shows, which are kept with the answer's
// source, so deleting a candidate (GDPR) also deletes the conversations that show them (forgetInChat in recruitment.ts).
// CVs are not read again: the chat gets the summary, notes, e-mails and history that the card shows.

import type Anthropic from '@anthropic-ai/sdk';
import { canUse, isAvailable, type Role } from '../../shared/access.js';
import { dayStart, shiftDay } from '../../shared/dashboard.js';
import { isUuid } from '../../shared/profile.js';
import {
  CANDIDATE_SORTS,
  STATUSES,
  STATUS_LABELS,
  canManageRecruitment,
  candidateName,
  foldText,
  isCandidateSort,
  lastApplied,
  markLabel,
  matchesSearch,
  sortCandidates,
  type Candidate,
  type CandidateListItem,
  type CandidateStatus,
  type Position,
} from '../../shared/recruitment.js';
import { AREAS, FLAGS, LEVELS, NO_FILTERS, RATINGS, SOURCES, matchesFilters, readLanguage, type CandidateFilters } from '../../shared/recruitmentFilters.js';
import { MODE_LABELS, interviewFacts, type Interview } from '../../shared/recruitmentInterviews.js';
import { todayInPoland } from './leave.js';
import { candidate, list, mailboxStatus, positions } from './recruitment.js';
import { interviewsBetween } from './recruitmentInterviews.js';

const str = (description: string) => ({ type: 'string', description });
const int = (description: string) => ({ type: 'integer', description });
const oneOfThem = (values: readonly string[], description: string) => ({ type: 'string', enum: [...values], description });

export const RECRUITMENT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'recruitment_candidates',
    description:
      'Candidates for work at Nutri Partners from Intranet → Recruitment, with the same search and filters as its list: how many match, how many in each status and for each position, and the cards (name, status, position, rating Yes / Maybe / No, languages, place, years of experience, one sentence about them, when they applied). Also the positions and when join@ was last read. Use it for "how many new applications", "who speaks German at C1 and lives near Rzeszów", "which candidates for logistics are rated Yes". For one person use recruitment_candidate.',
    input_schema: {
      type: 'object',
      properties: {
        query: str('Optional words to look for in the name, position, place, languages and the summary of the CV (the summary is in Polish). Every word has to match, so use few, in the basic form.'),
        status: oneOfThem(['active', 'all', ...STATUSES], 'active (default) = not hired and not rejected; all; or one status.'),
        position: str('Optional: part of the position\'s title, or "none" for candidates without a position.'),
        languages: { type: 'array', maxItems: 3, items: { type: 'object', properties: { name: str('The language in English, e.g. German.'), level: oneOfThem(LEVELS, 'Optional: at least this level.') }, required: ['name'] }, description: 'Optional: the candidate speaks all of them.' },
        minYears: int('Optional: at least so many years of experience.'),
        maxYears: int('Optional: at most so many years of experience.'),
        area: oneOfThem(AREAS, 'Optional: where they live: rzeszow (and Podkarpackie), lublin (and Lubelskie), poland = elsewhere in Poland, abroad, unknown.'),
        rating: oneOfThem(RATINGS, 'Optional: yes, maybe, no, or none = not rated yet.'),
        source: oneOfThem(Object.keys(SOURCES), 'Optional: join = e-mail to join@, pracuj = Pracuj.pl, manual = added by hand.'),
        days: int('Optional: applied in the last so many days.'),
        only: { type: 'array', items: { type: 'string', enum: [...FLAGS] }, description: 'Optional: cv = with a file, consent = agreed to future recruitments, again = applied more than once.' },
        sort: oneOfThem(CANDIDATE_SORTS, 'Default newest.'),
        limit: int('How many cards, 1–40 (default 20). The numbers always count all that match; 1 is enough for a count.'),
      },
    },
  },
  {
    name: 'recruitment_candidate',
    description:
      "One candidate's card from Recruitment: contact details, position, status, rating, the summary of the CV (experience, education, languages, how they fit the position), notes of the team, interviews with the participants' ratings and the candidate's answer, e-mails with the candidate, the last changes and when the data is deleted. By name, or by id from recruitment_candidates or from the screen. Several people with the name = a list to choose from.",
    input_schema: { type: 'object', properties: { name: str('The first and last name, or a part of it, in the basic form.'), id: str('The id of the card, when known.') } },
  },
  {
    name: 'recruitment_interviews',
    description: 'Interviews with candidates in a period (Recruitment): who, when, online or on site, who takes part, whether the candidate confirmed or asked for another time, and the ratings given after it. Use it for "what interviews do we have this week", "who has not confirmed", "which interviews still have no rating".',
    input_schema: { type: 'object', properties: { from: str('The first day, YYYY-MM-DD (default today).'), to: str('The last day, YYYY-MM-DD (default 14 days after the first; at most a year).') } },
  },
];

export const isRecruitmentTool = (name: string) => RECRUITMENT_TOOLS.some((t) => t.name === name);

/** The people who open Recruitment, and only where the module is on. */
export const seesRecruitment = (person: { role: Role; apps: readonly string[] }, modules = process.env.VITE_HUB_MODULES) =>
  isAvailable('recruitment', modules) && (canUse(person, 'recruitment') || canManageRecruitment(person));

export interface RecruitmentAnswer {
  data: Record<string, unknown>;
  /** The candidates whose data is in it. */
  candidates: string[];
}

const text = (value: unknown, max = 100) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const known = <T extends string>(all: readonly T[], value: unknown): T | null => (all.includes(value as T) ? (value as T) : null);
const whole = (value: unknown, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(Math.round(value), min), max) : null);
const link = (id: string) => `/recruitment/${id}`;
const rating = (value: number | null) => (value ? markLabel(value) : 'not rated');

/** The arguments of recruitment_candidates as the filters of the list; anything unknown is left out. */
export function filtersOf(input: Record<string, unknown>): CandidateFilters {
  const languages = (Array.isArray(input.languages) ? input.languages : [])
    .map((l) => {
      const value = (l ?? {}) as { name?: unknown; level?: unknown };
      const name = readLanguage(text(value.name) ?? '')?.name;
      return name ? { name, level: known(LEVELS, value.level) } : null;
    })
    .filter((l) => l !== null)
    .slice(0, 3);
  return {
    ...NO_FILTERS,
    status: known(['active', 'all', ...STATUSES] as const, input.status) ?? 'active',
    languages,
    minYears: whole(input.minYears, 0, 60),
    maxYears: whole(input.maxYears, 0, 60),
    area: known(AREAS, input.area),
    rating: known(RATINGS, input.rating),
    source: known(Object.keys(SOURCES) as (keyof typeof SOURCES)[], input.source),
    days: whole(input.days, 1, 3650),
    flags: FLAGS.filter((f) => Array.isArray(input.only) && input.only.includes(f)),
  };
}

const count = (labels: string[]) => {
  const counts: Record<string, number> = {};
  for (const l of labels) counts[l] = (counts[l] ?? 0) + 1;
  return counts;
};

/** A card of the list as the model needs it: no contact details, those are on the card of one person. */
const cardOf = (c: CandidateListItem) => ({
  id: c.id,
  name: c.fullName ?? 'Name not read',
  status: STATUS_LABELS[c.status],
  position: c.positionTitle,
  ...(c.appliedFor && c.appliedFor !== c.positionTitle ? { appliedFor: c.appliedFor } : {}),
  rating: rating(c.rating),
  applied: lastApplied(c).slice(0, 10),
  ...(c.applications > 1 ? { applications: c.applications } : {}),
  source: SOURCES[c.source],
  ...(c.languages.length ? { languages: c.languages } : {}),
  ...(c.location ? { lives: c.location } : {}),
  ...(c.yearsExperience !== null ? { yearsOfExperience: c.yearsExperience } : {}),
  ...(c.headline ? { about: c.headline } : {}),
});

/** recruitment_candidates on the cards of the module. */
export function candidatesForChat(items: readonly CandidateListItem[], all: readonly Position[], input: Record<string, unknown>, now = new Date()): RecruitmentAnswer {
  const openPositions = all.map((p) => ({ title: p.title, open: p.open, candidates: p.candidates }));
  const asked = text(input.position);
  const none = asked !== null && /^(none|no position|bez stanowiska)$/i.test(asked);
  const wanted = asked && !none ? all.filter((p) => foldText(p.title).includes(foldText(asked))) : [];
  if (asked && !none && !wanted.length) return { data: { note: `No position matches "${asked}". Choose one of the positions, or look for the words with query.`, positions: openPositions }, candidates: [] };
  const filters = filtersOf(input);
  const found = items.filter(
    (c) => matchesFilters(c, filters, now) && matchesSearch(c, text(input.query) ?? '') && (!asked || (none ? !c.positionId : wanted.some((p) => p.id === c.positionId))),
  );
  const shown = sortCandidates(found, isCandidateSort(input.sort) ? input.sort : 'newest').slice(0, whole(input.limit, 1, 40) ?? 20);
  return {
    data: {
      page: '/recruitment',
      total: found.length,
      byStatus: count(found.map((c) => STATUS_LABELS[c.status])),
      byPosition: count(found.map((c) => c.positionTitle ?? 'no position')),
      notRated: found.filter((c) => !c.rating).length,
      ...(filters.status === 'active' ? { note: 'Hired and rejected candidates are not counted (status: all counts everyone).' } : {}),
      positions: openPositions,
      candidates: shown.map(cardOf),
    },
    candidates: shown.map((c) => c.id),
  };
}

const interviewOf = (i: Interview, now: Date) => {
  const { date, time } = interviewFacts(i);
  const over = new Date(i.endsAt).getTime() < now.getTime();
  return {
    date,
    time,
    how: MODE_LABELS[i.mode],
    ...(i.mode === 'onsite' && i.place ? { place: i.place } : {}),
    state: i.status === 'cancelled' ? 'cancelled' : over ? 'over' : 'planned',
    candidateAnswer: i.candidateAnswer === 'confirmed' ? 'confirmed' : i.candidateAnswer === 'reschedule' ? 'asks for another time' : 'no answer yet',
    ...(i.candidateNote ? { candidateNote: i.candidateNote.slice(0, 500) } : {}),
    team: i.people.map((p) => ({ name: p.name, ...(p.rating ? { rating: markLabel(p.rating) } : over && i.status !== 'cancelled' ? { rating: 'not given yet' } : {}), ...(p.note ? { note: p.note.slice(0, 500) } : {}) })),
  };
};

/** What the assistant tells about one candidate: the card, without the files themselves. */
export function candidateForChat(c: Candidate, now = new Date()): Record<string, unknown> {
  const status = (value: unknown) => STATUS_LABELS[value as CandidateStatus] ?? undefined;
  return {
    found: true,
    link: link(c.id),
    ...cardOf(c),
    email: c.email,
    phone: c.phone,
    firstApplied: c.receivedAt.slice(0, 10),
    cvSummary: c.summary ?? (c.summaryState === 'pending' ? 'The CV has not been read yet.' : 'There is no summary (no CV, or it could not be read).'),
    files: c.files.map((f) => f.name),
    notes: c.notes.slice(-10).map((n) => ({ at: n.createdAt.slice(0, 10), by: n.author, note: n.body.slice(0, 1000) })),
    interviews: c.interviews.slice(0, 5).map((i) => interviewOf(i, now)),
    emails: c.messages.slice(0, 8).map((m) => ({ at: m.sentAt.slice(0, 10), from: m.direction === 'in' ? 'the candidate' : (m.sentBy ?? 'Nutri Partners'), subject: m.subject, text: m.body.slice(0, 800) })),
    history: c.events
      .filter((e) => e.action !== 'file_opened' && e.action !== 'summary')
      .slice(0, 12)
      .map((e) => ({ at: e.createdAt.slice(0, 10), by: e.actor, what: e.action, to: e.action === 'status' ? status(e.details.to) : undefined })),
    consentToFutureRecruitments: c.futureConsent,
    dataDeletedOn: c.deleteAfter ?? 'not set while the recruitment goes on',
    ...(c.duplicates.length ? { maybeTheSamePerson: c.duplicates.map((d) => candidateName(d)) } : {}),
  };
}

/** The cards whose name has every word asked for; an exact name wins over longer ones. */
export function namedCandidates(items: readonly CandidateListItem[], name: string): CandidateListItem[] {
  const words = foldText(name).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const parts = (c: CandidateListItem) => foldText(c.fullName ?? '').split(/[\s-]+/).filter(Boolean);
  const exact = items.filter((c) => words.every((w) => w.split('-').every((x) => parts(c).includes(x))));
  return exact.length ? exact : items.filter((c) => words.every((w) => foldText(c.fullName ?? '').includes(w)));
}

async function oneCandidate(input: Record<string, unknown>): Promise<RecruitmentAnswer> {
  const missing = { data: { found: false, note: 'There is no such candidate in Recruitment. Their data may have been deleted, or the name is written differently.' }, candidates: [] };
  const items = await list('application');
  let id = isUuid(input.id) ? input.id : null;
  if (id && !items.some((c) => c.id === id)) return missing;
  if (!id) {
    const name = text(input.name);
    if (!name) return { data: { found: false, note: 'Give the name of the candidate.' }, candidates: [] };
    const named = namedCandidates(items, name);
    if (!named.length) return missing;
    if (named.length > 1) {
      const shown = named.slice(0, 10);
      return { data: { found: true, note: 'Several candidates match: ask which one, or call again with the id.', total: named.length, candidates: shown.map(cardOf) }, candidates: shown.map((c) => c.id) };
    }
    id = named[0].id;
  }
  return { data: candidateForChat(await candidate(id)), candidates: [id] };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The days of recruitment_interviews: 14 days from today, or what was asked, at most a year. */
export function interviewPeriod(input: Record<string, unknown>, today: string): { from: string; to: string } {
  const day = (value: unknown) => (typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(value)) ? value : null);
  const from = day(input.from) ?? (day(input.to) && day(input.to)! < today ? shiftDay(day(input.to)!, -14) : today);
  const to = day(input.to) ?? shiftDay(from, 14);
  const last = shiftDay(from, 366);
  return { from, to: to < from ? from : to > last ? last : to };
}

async function interviews(input: Record<string, unknown>, now = new Date()): Promise<RecruitmentAnswer> {
  const today = todayInPoland();
  const { from, to } = interviewPeriod(input, today);
  const found = await interviewsBetween(dayStart(from), dayStart(shiftDay(to, 1)));
  const shown = found.slice(0, 40);
  return {
    data: { from, to, today, total: found.length, interviews: shown.map((i) => ({ candidate: i.candidate.name ?? 'Name not read', id: i.candidate.id, position: i.candidate.position, ...interviewOf(i, now) })) },
    candidates: [...new Set(shown.map((i) => i.candidate.id))],
  };
}

/** Runs a Recruitment tool; the caller has checked seesRecruitment. */
export async function runRecruitmentTool(name: string, input: Record<string, unknown>): Promise<RecruitmentAnswer> {
  if (name === 'recruitment_candidate') return oneCandidate(input);
  if (name === 'recruitment_interviews') return interviews(input);
  const [items, all, mailbox] = await Promise.all([list('application'), positions(), mailboxStatus()]);
  const answer = candidatesForChat(items, all, input);
  return { ...answer, data: { ...answer.data, joinMailboxLastRead: mailbox.lastRunAt } };
}
