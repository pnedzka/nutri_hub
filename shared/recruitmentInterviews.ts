// Recruitment, stage 3 (13.12.2026, owner's decision): interviews. We choose one time (the candidate does not pick
// from several), the team members who take part, and whether it is online (a link) or at an office (Rzeszów or
// Lublin). Clashes with the participants' other events, leave and interviews are warnings, never a block. Pure rules,
// tested in recruitmentInterviews.test.ts; the server is api/_lib/recruitmentInterviews.ts.

import { dayOf, dayStart, isDay, shiftDay, warsawTime } from './dashboard.js';
import { isUuid } from './profile.js';
import { RecruitmentError, firstName } from './recruitment.js';

export const INTERVIEW_MODES = ['online', 'onsite'] as const;
export type InterviewMode = (typeof INTERVIEW_MODES)[number];
export const MODE_LABELS: Record<InterviewMode, string> = { online: 'Online', onsite: 'On site' };

/** Interview lengths offered in the form (minutes). */
export const DURATIONS = [30, 45, 60, 90, 120] as const;
export const MAX_PARTICIPANTS = 12;

export interface TeamMember {
  id: string;
  name: string;
  /** Has Recruitment (or is an administrator): sees the candidate's card and CV. */
  recruitment: boolean;
}

export interface InterviewOffice {
  id: string;
  name: string;
  address: string;
}

export type GuestAnswer = 'pending' | 'going' | 'not_going';

export interface InterviewPerson {
  id: string;
  name: string;
  /** Going / Not going in the company calendar; null when the interview is not in the calendar. */
  response: GuestAnswer | null;
  rating: number | null;
  note: string | null;
  ratedAt: string | null;
}

export interface Interview {
  id: string;
  startsAt: string;
  endsAt: string;
  mode: InterviewMode;
  officeId: string | null;
  /** The office's address (on site). */
  place: string | null;
  meetingUrl: string | null;
  status: 'scheduled' | 'cancelled';
  createdBy: string | null;
  /** The event is in the company Google calendar. */
  inCalendar: boolean;
  people: InterviewPerson[];
  /** The candidate's answer from the link in the e-mail (stage 3b); cleared when the time changes. */
  candidateAnswer: CandidateAnswer | null;
  candidateNote: string | null;
  candidateAnsweredAt: string | null;
}

export type CandidateAnswer = 'confirmed' | 'reschedule';

/** The public page /interview/<token>: only the time and place (no name, no other data of the candidate). */
export interface InterviewInvite {
  date: string;
  time: string;
  mode: InterviewMode;
  place: string | null;
  meetingUrl: string | null;
  state: 'scheduled' | 'cancelled' | 'over';
  answer: CandidateAnswer | null;
  note: string | null;
}

/** The candidate's token in the link: 64 hexadecimal characters. */
export const isInviteToken = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** The candidate's answer: { answer: 'confirmed' | 'reschedule', note? } (a note is asked for with another time). */
export function cleanAnswer(input: unknown): { answer: CandidateAnswer; note: string | null } {
  const b = (input ?? {}) as Record<string, unknown>;
  if (b.answer !== 'confirmed' && b.answer !== 'reschedule') throw new RecruitmentError('Choose an answer.');
  const note = typeof b.note === 'string' ? b.note.trim() : '';
  if (note.length > 1000) throw new RecruitmentError('The message can have up to 1000 characters.');
  return { answer: b.answer, note: note || null };
}

export interface CleanInterview {
  startsAt: string;
  endsAt: string;
  mode: InterviewMode;
  officeId: string | null;
  meetingUrl: string | null;
  people: string[];
}

/** A clash found for a participant (or for everyone: a company event visible to everyone). */
export interface InterviewConflict {
  /** null: the whole company (an event visible to everyone). */
  userId: string | null;
  name: string | null;
  kind: 'event' | 'company' | 'leave' | 'remote' | 'interview';
  title: string;
  start: string;
  end: string;
  allDay: boolean;
}

export interface ConflictCheck {
  conflicts: InterviewConflict[];
  /** The company calendar could be read (it is set up in production only). */
  calendarChecked: boolean;
}

const isHttps = (url: string) => {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
};

const isTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/**
 * The form: { date, time, duration, mode, officeId?, meetingUrl?, people }. Throws RecruitmentError for the person.
 * `savedStart`: the start of the interview being changed; an interview that has begun keeps it (to fix the people or the
 * link), only a new time must be in the future.
 */
export function cleanInterview(input: unknown, now = new Date(), savedStart: string | null = null): CleanInterview {
  const b = (input ?? {}) as Record<string, unknown>;
  if (!isDay(b.date)) throw new RecruitmentError('Choose the date of the interview.');
  if (!isTime(b.time)) throw new RecruitmentError('Choose the time of the interview.');
  const duration = Number(b.duration);
  if (!Number.isInteger(duration) || duration < 15 || duration > 480) throw new RecruitmentError('The interview lasts from 15 minutes to 8 hours.');
  if (!INTERVIEW_MODES.includes(b.mode as InterviewMode)) throw new RecruitmentError('Choose online or on site.');
  const mode = b.mode as InterviewMode;
  const startsAt = warsawTime(b.date, b.time);
  const sameStart = savedStart !== null && new Date(savedStart).getTime() === new Date(startsAt).getTime();
  if (!sameStart && new Date(startsAt).getTime() < now.getTime() - 5 * 60_000) throw new RecruitmentError('The interview cannot start in the past.');
  const endsAt = new Date(new Date(startsAt).getTime() + duration * 60_000).toISOString();
  let officeId: string | null = null;
  let meetingUrl: string | null = null;
  if (mode === 'onsite') {
    if (!isUuid(b.officeId)) throw new RecruitmentError('Choose the office.');
    officeId = b.officeId;
  } else if (typeof b.meetingUrl === 'string' && b.meetingUrl.trim()) {
    const url = b.meetingUrl.trim();
    if (!isHttps(url) || url.length > 500) throw new RecruitmentError('The meeting link must start with https:// (Google Meet, Teams, Zoom).');
    meetingUrl = url;
  }
  if (!Array.isArray(b.people) || !b.people.length) throw new RecruitmentError('Choose who takes part in the interview.');
  const people = [...new Set(b.people)];
  if (!people.every(isUuid)) throw new RecruitmentError('A participant is not valid.');
  if (people.length > MAX_PARTICIPANTS) throw new RecruitmentError(`An interview can have up to ${MAX_PARTICIPANTS} participants.`);
  return { startsAt, endsAt, mode, officeId, meetingUrl, people: people as string[] };
}

/** A participant's rating: { rating 1–5, note? }. */
export function cleanScore(input: unknown): { rating: number; note: string | null } {
  const b = (input ?? {}) as Record<string, unknown>;
  const rating = Number(b.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new RecruitmentError('Choose a rating from 1 to 5.');
  if (b.note !== undefined && b.note !== null && typeof b.note !== 'string') throw new RecruitmentError('The note is invalid.');
  const note = typeof b.note === 'string' ? b.note.trim() : '';
  if (note.length > 2000) throw new RecruitmentError('The note can have up to 2000 characters.');
  return { rating, note: note || null };
}

/** Two time ranges overlap (the end is not part of the range: 10:00–11:00 and 11:00–12:00 do not clash). */
export const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) =>
  new Date(aStart).getTime() < new Date(bEnd).getTime() && new Date(bStart).getTime() < new Date(aEnd).getTime();

/** The time range of whole days (YYYY-MM-DD, the last day included), in Polish time. */
export const daysRange = (first: string, last: string) => ({ start: dayStart(first), end: dayStart(shiftDay(last, 1)) });

/** The days (Polish time) an interview touches: for the leave check. */
export const interviewDays = (startsAt: string, endsAt: string) => ({ first: dayOf(new Date(startsAt)), last: dayOf(new Date(new Date(endsAt).getTime() - 1)) });

const DATE = new Intl.DateTimeFormat('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Warsaw' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Warsaw' });

/** "17.12.2026", "10:00–11:00" and the place, for the e-mail to the candidate (EN and PL templates alike). */
export function interviewFacts(i: Pick<Interview, 'startsAt' | 'endsAt' | 'mode' | 'place' | 'meetingUrl'>): { date: string; time: string; place: string } {
  const place = i.mode === 'onsite' ? (i.place?.trim() || 'Nutri Partners office') : i.meetingUrl ? `online: ${i.meetingUrl}` : 'online';
  return { date: DATE.format(new Date(i.startsAt)), time: `${TIME.format(new Date(i.startsAt))}–${TIME.format(new Date(i.endsAt))}`, place };
}

/** The candidate's next interview (scheduled, not over), for the template fields. */
export function nextInterview<T extends Pick<Interview, 'status' | 'endsAt' | 'startsAt'>>(list: T[], now = new Date()): T | null {
  return [...list].filter((i) => i.status === 'scheduled' && new Date(i.endsAt).getTime() > now.getTime()).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0] ?? null;
}

/** The event's title in the company calendar: the first name and the initial only (others may see the calendar). */
export function interviewTitle(fullName: string | null): string {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const first = firstName(fullName);
  const last = parts.length > 1 ? `${parts[parts.length - 1][0].toUpperCase()}.` : '';
  const who = [first, last].filter(Boolean).join(' ');
  return who ? `Rozmowa rekrutacyjna: ${who}` : 'Rozmowa rekrutacyjna';
}

/** The average of the participants' ratings (one decimal), or null. */
export function averageScore(people: Pick<InterviewPerson, 'rating'>[]): number | null {
  const rated = people.map((p) => p.rating).filter((r): r is number => typeof r === 'number');
  return rated.length ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10 : null;
}

/** What changed for the participants: the time and/or the place. */
export function interviewChanges(before: Pick<CleanInterview, 'startsAt' | 'endsAt' | 'mode' | 'officeId' | 'meetingUrl'>, after: Pick<CleanInterview, 'startsAt' | 'endsAt' | 'mode' | 'officeId' | 'meetingUrl'>): ('when' | 'where')[] {
  const when = new Date(before.startsAt).getTime() !== new Date(after.startsAt).getTime() || new Date(before.endsAt).getTime() !== new Date(after.endsAt).getTime();
  const where = before.mode !== after.mode || (before.officeId ?? '') !== (after.officeId ?? '') || (before.meetingUrl ?? '') !== (after.meetingUrl ?? '');
  return [...(when ? (['when'] as const) : []), ...(where ? (['where'] as const) : [])];
}

/** One line of the alert: "Anna Nowak: Team meeting, 10:00–11:00". */
export function conflictText(c: InterviewConflict): string {
  const who = c.userId ? (c.name ?? 'Someone') : 'Everyone';
  const when = c.allDay ? 'all day' : `${TIME.format(new Date(c.start))}–${TIME.format(new Date(c.end))}`;
  return `${who}: ${c.title}, ${when}`;
}

/** The place of an interview on site, as the e-mails show it: "Nutri Partners, <address>". */
export const officePlace = (office: Pick<InterviewOffice, 'name' | 'address'>) => `Nutri Partners, ${office.address.trim() || office.name}`;

/** The form's fields of a saved interview (for "Change"). */
export function interviewForm(i: Pick<Interview, 'startsAt' | 'endsAt' | 'mode' | 'officeId' | 'meetingUrl' | 'people'>) {
  const minutes = Math.round((new Date(i.endsAt).getTime() - new Date(i.startsAt).getTime()) / 60_000);
  return { date: dayOf(new Date(i.startsAt)), time: TIME.format(new Date(i.startsAt)), duration: minutes, mode: i.mode, officeId: i.officeId ?? '', meetingUrl: i.meetingUrl ?? '', people: i.people.map((p) => p.id) };
}
