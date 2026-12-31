// AI Assistant: questions about Recruitment (Paweł 30.12.2026), for the people who open the module (the same rule as
// api/_lib/recruitment.ts: `recruitment`, Recruitment administration, administrators). Read only, through the module's
// own code, so the chat finds the same candidates as the list with its search and filters.
//
// Candidates' data is personal: a result carries the ids of the candidates it shows, which are kept with the answer's
// source, so deleting a candidate (GDPR) also deletes the conversations that show them (forgetInChat in recruitment.ts).
// Besides what the card shows, the chat knows the full text of the CVs and attachments (recruitmentTexts.ts, 30.12.2026)
// and the text of the application; whose files it read is noted in the candidate's history, like an opened file.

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
import { workingDaysSince } from './contractReminders.js';
import { applicationTexts, candidate, list, mailboxStatus, noteReadInChat, positions, readTextsOf } from './recruitment.js';
import { interviewsBetween } from './recruitmentInterviews.js';
import { STUCK_AFTER, nameFrom } from './recruitmentNotices.js';
import { waitingNow } from './recruitmentOverview.js';
import { fileTexts, type FileText } from './recruitmentTexts.js';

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
        query: str('Optional words to look for in the name, position, place, languages, the summary (in Polish), the full text of the CVs and attachments and the text of the application (in the candidate\'s language). Every word has to match (the beginning of a word is enough, e.g. logist), so use few; try the other language too when little is found.'),
        status: oneOfThem(['active', 'all', ...STATUSES], 'active (default) = not hired and not rejected (with rating no also those rejected with a No); all; or one status. A rating sets the status: yes or maybe = screening, no = rejected; new = nobody has rated them yet.'),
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
      "One candidate's card from Recruitment: contact details, position, status, rating, the summary of the CV (experience, education, languages, how they fit the position), notes of the team, interviews with the participants' ratings and the candidate's answer, e-mails with the candidate, the text of the application, the last changes and when the data is deleted. With documents: true also the full text of the CV and attachments: for anything the summary does not say. By name, or by id from recruitment_candidates or from the screen. Several people with the name = a list to choose from.",
    input_schema: { type: 'object', properties: { name: str('The first and last name, or a part of it, in the basic form.'), id: str('The id of the card, when known.'), documents: { type: 'boolean', description: 'true = also the full text of the CV, the attachments and the application.' } } },
  },
  {
    name: 'recruitment_interviews',
    description: 'Interviews with candidates in a period (Recruitment): who, when, online or on site, who takes part, whether the candidate confirmed or asked for another time, and the ratings given after it. Use it for "what interviews do we have this week", "who has not confirmed", "which interviews still have no rating".',
    input_schema: { type: 'object', properties: { from: str('The first day, YYYY-MM-DD (default today).'), to: str('The last day, YYYY-MM-DD (default 14 days after the first; at most a year).') } },
  },
  {
    name: 'recruitment_waiting',
    description:
      'What waits in Recruitment now: candidates whose last e-mail has no answer from us, accepted candidates (rated Yes) where nothing has happened for some working days, and interviews of the last 30 days without a rating of a participant. Use it for "who waits for our answer", "what is overdue in recruitment", "whom did we forget".',
    input_schema: { type: 'object', properties: {} },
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
    ratings: RATINGS.filter((r) => r === input.rating),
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

/** The full texts of one candidate for the search: the CVs, the attachments and the application. */
export type Documents = ReadonlyMap<string, readonly { name: string; text: string }[]>;

/** Where a word starts in a text, or -1; a word of up to 3 letters (SAP, WMS) has to be a whole word. */
export function wordAt(folded: string, word: string): number {
  const letter = /[\p{L}\p{N}]/u;
  for (let i = folded.indexOf(word); i >= 0; i = folded.indexOf(word, i + 1)) {
    const end = folded[i + word.length];
    if ((i === 0 || !letter.test(folded[i - 1]) || !letter.test(word[0])) && (word.length > 3 || !end || !letter.test(end))) return i;
  }
  return -1;
}

/** The words of `query` the card itself lacks, found in the documents: a piece of text for each, or null when one is nowhere. */
export function foundInDocuments(c: CandidateListItem, documents: readonly { name: string; text: string }[], query: string): { file: string; text: string }[] | null {
  const missing = query.split(/\s+/).filter((w) => foldText(w) && !matchesSearch(c, w));
  const folded = documents.map((d) => ({ ...d, folded: foldText(d.text) }));
  const pieces: { file: string; text: string }[] = [];
  for (const w of missing) {
    const word = foldText(w);
    const hit = folded.map((d) => ({ d, at: wordAt(d.folded, word) })).find((x) => x.at >= 0);
    if (!hit) return null;
    // Folding keeps the length of composed letters, so the place is the same in the text itself (or very near).
    pieces.push({ file: hit.d.name, text: hit.d.text.slice(Math.max(0, hit.at - 60), hit.at + word.length + 80).replace(/\s+/g, ' ').trim() });
  }
  return pieces;
}

/** recruitment_candidates on the cards of the module; `documents` are read only for a query. */
export function candidatesForChat(items: readonly CandidateListItem[], all: readonly Position[], input: Record<string, unknown>, now = new Date(), documents: Documents = new Map()): RecruitmentAnswer {
  const openPositions = all.map((p) => ({ title: p.title, open: p.open, candidates: p.candidates }));
  const asked = text(input.position);
  const none = asked !== null && /^(none|no position|bez stanowiska)$/i.test(asked);
  const wanted = asked && !none ? all.filter((p) => foldText(p.title).includes(foldText(asked))) : [];
  if (asked && !none && !wanted.length) return { data: { note: `No position matches "${asked}". Choose one of the positions, or look for the words with query.`, positions: openPositions }, candidates: [] };
  const filters = filtersOf(input);
  const query = text(input.query) ?? '';
  const pieces = new Map<string, { file: string; text: string }[]>();
  const matches = (c: CandidateListItem) => {
    if (matchesSearch(c, query)) return true;
    const hit = foundInDocuments(c, documents.get(c.id) ?? [], query);
    if (hit) pieces.set(c.id, hit);
    return hit !== null;
  };
  const found = items.filter(
    (c) => matchesFilters(c, filters, now) && (!asked || (none ? !c.positionId : wanted.some((p) => p.id === c.positionId))) && matches(c),
  );
  const shown = sortCandidates(found, isCandidateSort(input.sort) ? input.sort : 'newest').slice(0, whole(input.limit, 1, 40) ?? 20);
  return {
    data: {
      page: '/recruitment',
      total: found.length,
      byStatus: count(found.map((c) => STATUS_LABELS[c.status])),
      byPosition: count(found.map((c) => c.positionTitle ?? 'no position')),
      notRated: found.filter((c) => !c.rating).length,
      ...(filters.status === 'active' ? { note: filters.ratings.includes('no') ? 'Rejected candidates are counted only when rated No, hired ones not at all (status: all counts everyone).' : 'Hired and rejected candidates are not counted (status: all counts everyone).' } : {}),
      positions: openPositions,
      ...(pieces.size ? { onlyInDocuments: pieces.size, documentsNote: 'These match only in the CV, an attachment or the application (foundIn), so the search on the page does not show them.' } : {}),
      candidates: shown.map((c) => ({ ...cardOf(c), ...(pieces.has(c.id) ? { foundIn: pieces.get(c.id)!.slice(0, 3) } : {}) })),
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

/** What the assistant tells about one candidate: the card, with the names of the files only. */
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
    ...(c.message ? { application: { subject: c.mailSubject, text: cut(c.message, 1500) } } : {}),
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

const cut = (value: string, max: number) => (value.length > max ? `${value.slice(0, max)}… (cut)` : value);

/** Characters of all documents of a candidate in one answer; a CV has 2–8 thousand. */
const DOCUMENTS_MAX = 30_000;

/** The full text of the application and the files, the newest file first, within DOCUMENTS_MAX. */
export function documentsForChat(message: string | null, files: readonly FileText[]): Record<string, unknown> {
  const why = { pending: 'not read yet, try again later', failed: 'could not be read', none: 'no text that can be read (e.g. a DOC or RTF file)' };
  let left = DOCUMENTS_MAX;
  const take = (value: string) => {
    const part = left > 0 ? cut(value, left) : '(left out: too much text)';
    left -= value.length;
    return part;
  };
  return {
    ...(message ? { applicationText: take(message) } : {}),
    documents: [...files].reverse().map((f) => (f.text ? { file: f.name, text: take(f.text) } : { file: f.name, note: why[f.state === 'done' ? 'none' : f.state] })),
  };
}

async function oneCandidate(input: Record<string, unknown>, readerId: string | undefined): Promise<RecruitmentAnswer> {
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
  const card = await candidate(id);
  const data = candidateForChat(card);
  if (input.documents !== true) return { data, candidates: [id] };
  await readTextsOf(id);
  const files = await fileTexts(id);
  // Reading a CV here counts as opening it (GDPR: the history says who had access).
  if (readerId) for (const f of files) if (f.text) await noteReadInChat(id, readerId, f.name);
  delete data.application;
  return { data: { ...data, ...documentsForChat(card.message, files) }, candidates: [id] };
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

/** recruitment_waiting: the same rules as the daily reminders (recruitmentNotices.ts), also before the days they wait for. */
async function waiting(now = new Date()): Promise<RecruitmentAnswer> {
  const { today, mails, stuck, unrated: past } = await waitingNow(now);
  const unrated = past
    .map((i) => ({ candidate: i.candidate.name ?? 'Name not read', id: i.candidate.id, link: link(i.candidate.id), date: interviewFacts(i).date, noRatingFrom: i.people.filter((p) => !p.rating).map((p) => p.name) }));
  const cardFacts = (c: Record<string, unknown>) => ({ candidate: nameFrom(c), id: String(c.id), link: link(String(c.id)), status: STATUS_LABELS[c.status as CandidateStatus] });
  const answers = mails.map(({ card, mail }) => ({ ...cardFacts(card), wroteOn: String(mail.sent_at).slice(0, 10), workingDays: workingDaysSince(String(mail.sent_at), today), subject: String(mail.subject) })).sort((a, b) => b.workingDays - a.workingDays);
  const steps = stuck.map(({ card, latest }) => ({ ...cardFacts(card), lastChange: latest.slice(0, 10), workingDays: workingDaysSince(latest, today) })).sort((a, b) => b.workingDays - a.workingDays);
  const MAX = 30;
  const shown = [answers.slice(0, MAX), steps.slice(0, MAX), unrated.slice(0, MAX)] as const;
  return {
    data: {
      today,
      waitForAnswer: { total: answers.length, rule: 'their last e-mail (of the last 30 days) has no e-mail from us and no interview after it', candidates: shown[0] },
      acceptedWithoutNextStep: { total: steps.length, rule: `rated Yes, not hired or rejected, and nothing new on the card for ${STUCK_AFTER} working days or more`, candidates: shown[1] },
      interviewsWithoutRating: { total: unrated.length, rule: 'interviews of the last 30 days', interviews: shown[2] },
    },
    candidates: [...new Set(shown.flatMap((l) => l.map((x) => x.id)))],
  };
}

/** The texts for the search, by candidate. */
async function allDocuments(): Promise<Documents> {
  const by = new Map<string, { name: string; text: string }[]>();
  const add = (id: string, name: string, value: string) => by.set(id, [...(by.get(id) ?? []), { name, text: value }]);
  const [files, messages] = await Promise.all([fileTexts(), applicationTexts()]);
  for (const f of files) if (f.text) add(f.candidateId, f.name, f.text);
  for (const m of messages) add(m.id, 'the application', m.text);
  return by;
}

/** Runs a Recruitment tool; the caller has checked seesRecruitment. */
export async function runRecruitmentTool(name: string, input: Record<string, unknown>, readerId?: string): Promise<RecruitmentAnswer> {
  if (name === 'recruitment_candidate') return oneCandidate(input, readerId);
  if (name === 'recruitment_waiting') return waiting();
  if (name === 'recruitment_interviews') return interviews(input);
  const [items, all, mailbox, documents] = await Promise.all([list('application'), positions(), mailboxStatus(), text(input.query) ? allDocuments() : undefined]);
  const answer = candidatesForChat(items, all, input, new Date(), documents);
  return { ...answer, data: { ...answer.data, joinMailboxLastRead: mailbox.lastRunAt } };
}
