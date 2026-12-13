// Recruitment, stage 3 (13.12.2026, owner's decision): interviews (README "Rekrutacja"). One time chosen by us, the
// team members who take part, online (a link) or at an office (Rzeszów or Lublin). Before saving, the form asks
// for clashes: the participants' events in the company Google calendar (invited or added by them, and events visible
// to everyone), their leave and remote work (Leave), and their other interviews. A clash is a warning, never a block
// (private Google calendars of the team are not visible: the company calendar is a plain Gmail calendar).
//
// Saving writes the event to the company calendar (production only: `writesCalendar`) with the participants as
// calendar_invites (they see it in the Intranet's calendar and answer Going / Not going), and tells the participants
// (the bell and an e-mail). The e-mail to the candidate is a separate step in the form (the "send" action, with the
// template fields {interview_date}, {interview_time}, {interview_place}). Each participant rates the interview.
//
// The event's title has the first name and the initial only; candidates' data is never logged.

import { canUse, toApps } from '../../shared/access.js';
import { googleCalendarLink, type CleanCalendarEvent } from '../../shared/dashboard.js';
import { isUuid } from '../../shared/profile.js';
import { RecruitmentError, canManageRecruitment, candidateName, positionForLetter, type CandidateStatus } from '../../shared/recruitment.js';
import {
  cleanInterview,
  cleanScore,
  daysRange,
  interviewChanges,
  interviewDays,
  interviewTitle,
  nextInterview,
  overlaps,
  interviewFacts,
  officePlace,
  type CandidateAnswer,
  type CleanInterview,
  type InterviewInvite,
  cleanAnswer,
  isInviteToken,
  type ConflictCheck,
  type GuestAnswer,
  type Interview,
  type InterviewConflict,
  type InterviewMode,
  type InterviewOffice,
  type TeamMember,
} from '../../shared/recruitmentInterviews.js';
import { changeGuests, dropGuests, guestsOf, invitablePeople, whenInPolish } from './calendarInvites.js';
import { calendarConfig, createEvent, deleteEvent, listEvents, updateEvent, writesCalendar } from './googleCalendar.js';
import { HttpError } from './http.js';
import { logError } from './monitoring.js';
import { notify, resolveTodos, type Recipient } from './notifications.js';
import { db } from './supabase.js';

type Row = Record<string, unknown>;
type Person = { id: string; email: string; full_name?: string | null };

function failed(where: string, error: { code?: string } | null | undefined): HttpError {
  logError(where, new Error(`${where} failed (${error?.code ?? 'unknown'})`), { code: error?.code });
  return new HttpError(500, 'The recruitment data could not be read or saved. Try again in a moment.');
}

async function run<T>(where: string, query: PromiseLike<{ data: T; error: { code?: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw failed(where, error);
  return data;
}

const input = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RecruitmentError) throw new HttpError(400, error.message);
    throw error;
  }
};

async function logEvent(candidateId: string, actorId: string | null, action: string, details: Record<string, unknown> = {}): Promise<void> {
  const { error } = await db().from('recruitment_events').insert({ candidate_id: candidateId, actor_id: actorId, action, details });
  if (error) logError('recruitment.event', new Error(`event failed (${error.code ?? 'unknown'})`), { code: error.code });
}

const nameOf = (r: Row) => (r.full_name as string | null)?.trim() || String(r.email ?? 'Former user');
const personName = (p: Person) => p.full_name?.trim() || p.email;

/** Active people of the team: who can take part in an interview (and whether they see Recruitment). */
export async function team(): Promise<TeamMember[]> {
  const rows = (await run('recruitment.team', db().from('profiles').select('id, email, full_name, role, apps').is('deactivated_at', null))) as Row[];
  return rows
    .map((r) => {
      const who = { role: r.role === 'admin' ? ('admin' as const) : ('user' as const), apps: toApps(r.apps) };
      return { id: String(r.id), name: nameOf(r), recruitment: canUse(who, 'recruitment') || canManageRecruitment(who) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

export async function offices(): Promise<InterviewOffice[]> {
  const rows = (await run('recruitment.offices', db().from('offices').select('id, name, address').order('name'))) as Row[];
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), address: String(r.address ?? '') }));
}

/** Whether interviews go to the company calendar here. */
export const interviewsInCalendar = () => writesCalendar() && Boolean(calendarConfig());

async function recipients(ids: string[]): Promise<Recipient[]> {
  if (!ids.length) return [];
  const rows = (await run('recruitment.interview.people', db().from('profiles').select('id, email, full_name').in('id', ids).is('deactivated_at', null))) as Row[];
  return rows.map((r) => ({ id: String(r.id), email: String(r.email ?? ''), name: nameOf(r) }));
}

const INTERVIEW_COLUMNS = 'id, candidate_id, starts_at, ends_at, mode, office_id, place, meeting_url, event_id, status, created_by, candidate_answer, candidate_note, candidate_answered_at';

/** The interviews of a candidate, the newest first, with the participants, their answers and ratings. */
export async function interviewsOf(candidateId: string): Promise<Interview[]> {
  const rows = (await run('recruitment.interviews', db().from('recruitment_interviews').select(INTERVIEW_COLUMNS).eq('candidate_id', candidateId).order('starts_at', { ascending: false }))) as Row[];
  if (!rows.length) return [];
  const people = (await run(
    'recruitment.interviews.people',
    db().from('recruitment_interview_people').select('interview_id, user_id, rating, note, rated_at').in('interview_id', rows.map((r) => String(r.id))),
  )) as Row[];
  const ids = [...new Set(people.map((p) => String(p.user_id)))];
  const names = new Map((ids.length ? ((await run('recruitment.interviews.names', db().from('profiles').select('id, email, full_name').in('id', ids))) as Row[]) : []).map((r) => [String(r.id), nameOf(r)]));
  const events = rows.map((r) => r.event_id as string | null).filter((e): e is string => Boolean(e));
  let answers = new Map<string, { id: string; response: GuestAnswer }[]>();
  try {
    answers = (await guestsOf(events)) as Map<string, { id: string; response: GuestAnswer }[]>;
  } catch (error) {
    logError('recruitment.interviews.guests', error);
  }
  return rows.map((r) => {
    const eventId = (r.event_id as string | null) ?? null;
    const guests = eventId ? (answers.get(eventId) ?? []) : [];
    return {
      id: String(r.id),
      startsAt: String(r.starts_at),
      endsAt: String(r.ends_at),
      mode: r.mode as InterviewMode,
      officeId: (r.office_id as string | null) ?? null,
      place: (r.place as string | null) ?? null,
      meetingUrl: (r.meeting_url as string | null) ?? null,
      status: r.status === 'cancelled' ? 'cancelled' : 'scheduled',
      createdBy: (r.created_by as string | null) ?? null,
      inCalendar: Boolean(eventId),
      candidateAnswer: (r.candidate_answer as CandidateAnswer | null) ?? null,
      candidateNote: (r.candidate_note as string | null) ?? null,
      candidateAnsweredAt: (r.candidate_answered_at as string | null) ?? null,
      people: people
        .filter((p) => p.interview_id === r.id)
        .map((p) => ({
          id: String(p.user_id),
          name: names.get(String(p.user_id)) ?? 'Former user',
          response: eventId ? (guests.find((g) => g.id === String(p.user_id))?.response ?? null) : null,
          rating: (p.rating as number | null) ?? null,
          note: (p.note as string | null) ?? null,
          ratedAt: (p.rated_at as string | null) ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pl')),
    };
  });
}

/** The template fields of the candidate's next interview (with the link to confirm it), or null. */
export async function nextInterviewFacts(candidateId: string, baseUrl: string): Promise<{ date: string; time: string; place: string; link: string } | null> {
  const rows = (await run('recruitment.interviews.next', db().from('recruitment_interviews').select('starts_at, ends_at, mode, place, meeting_url, status, candidate_token').eq('candidate_id', candidateId).eq('status', 'scheduled'))) as Row[];
  const next = nextInterview(rows.map((r) => ({ startsAt: String(r.starts_at), endsAt: String(r.ends_at), mode: r.mode as InterviewMode, place: (r.place as string | null) ?? null, meetingUrl: (r.meeting_url as string | null) ?? null, status: 'scheduled' as const, token: String(r.candidate_token) })));
  return next ? { ...interviewFacts(next), link: `${baseUrl}/interview/${next.token}` } : null;
}

// --- clashes --------------------------------------------------------------------------------------------------------

const LEAVE_TITLES: Record<string, string> = { business_trip: 'Business trip', remote_work: 'Remote work' };

/** The participants' clashes with the time of an interview (warnings). `excludeId`: the interview being changed. */
export async function checkConflicts(clean: Pick<CleanInterview, 'startsAt' | 'endsAt' | 'mode' | 'people'>, excludeId: string | null): Promise<ConflictCheck> {
  const ids = clean.people;
  const conflicts: InterviewConflict[] = [];
  const names = new Map((await recipients(ids)).map((p) => [p.id, p.name]));

  // Other interviews of the same people.
  let others = (await run(
    'recruitment.conflicts.interviews',
    db().from('recruitment_interviews').select('id, starts_at, ends_at, event_id').eq('status', 'scheduled').lt('starts_at', clean.endsAt).gt('ends_at', clean.startsAt),
  )) as Row[];
  let ownEvent: string | null = null;
  if (excludeId) {
    ownEvent = ((others.find((o) => o.id === excludeId)?.event_id as string | null) ?? null) || ownEvent;
    if (!ownEvent) {
      const own = (await run('recruitment.conflicts.own', db().from('recruitment_interviews').select('event_id').eq('id', excludeId).maybeSingle())) as Row | null;
      ownEvent = (own?.event_id as string | null) ?? null;
    }
    others = others.filter((o) => o.id !== excludeId);
  }
  const interviewEvents = new Set(others.map((o) => o.event_id as string | null).filter(Boolean) as string[]);
  if (others.length) {
    const taken = (await run(
      'recruitment.conflicts.people',
      db().from('recruitment_interview_people').select('interview_id, user_id').in('interview_id', others.map((o) => String(o.id))).in('user_id', ids),
    )) as Row[];
    for (const t of taken) {
      const o = others.find((x) => x.id === t.interview_id)!;
      conflicts.push({ userId: String(t.user_id), name: names.get(String(t.user_id)) ?? null, kind: 'interview', title: 'Another interview', start: String(o.starts_at), end: String(o.ends_at), allDay: false });
    }
  }

  // Leave, business trips and (for interviews on site) remote work.
  const days = interviewDays(clean.startsAt, clean.endsAt);
  const leave = (await run(
    'recruitment.conflicts.leave',
    db().from('leave_requests').select('user_id, type, start_date, end_date, status').in('user_id', ids).in('status', ['approved', 'pending']).lte('start_date', days.last).gte('end_date', days.first),
  )) as Row[];
  for (const l of leave) {
    const remote = l.type === 'remote_work';
    if (remote && clean.mode !== 'onsite') continue;
    const range = daysRange(String(l.start_date), String(l.end_date));
    const title = `${LEAVE_TITLES[String(l.type)] ?? 'Absent'}${l.status === 'pending' ? ' (request waiting)' : ''}`;
    conflicts.push({ userId: String(l.user_id), name: names.get(String(l.user_id)) ?? null, kind: remote ? 'remote' : 'leave', title, start: range.start, end: range.end, allDay: true });
  }

  // The company calendar (production; elsewhere it is not set up).
  let calendarChecked = false;
  if (calendarConfig()) {
    try {
      const events = (await listEvents(clean.startsAt, clean.endsAt)) ?? [];
      calendarChecked = true;
      const relevant = events.filter((e) => {
        const key = e.series ?? e.id;
        if (key === ownEvent || e.id === ownEvent || interviewEvents.has(key) || interviewEvents.has(e.id)) return false;
        const start = e.allDay ? daysRange(e.start, e.start).start : e.start;
        const end = e.allDay ? daysRange(e.end, e.end).start : e.end;
        return overlaps(clean.startsAt, clean.endsAt, start, end);
      });
      const guests = await guestsOf(relevant.map((e) => e.series ?? e.id));
      for (const e of relevant) {
        const start = e.allDay ? daysRange(e.start, e.start).start : e.start;
        const end = e.allDay ? daysRange(e.end, e.end).start : e.end;
        const who = new Set((guests.get(e.series ?? e.id) ?? []).filter((g) => g.response !== 'not_going').map((g) => g.id));
        if (e.createdBy) who.add(e.createdBy);
        const hit = ids.filter((id) => who.has(id));
        for (const id of hit) conflicts.push({ userId: id, name: names.get(id) ?? null, kind: 'event', title: e.title, start, end, allDay: e.allDay });
        if (!hit.length && e.everyone) conflicts.push({ userId: null, name: null, kind: 'company', title: e.title, start, end, allDay: e.allDay });
      }
    } catch (error) {
      logError('recruitment.conflicts.calendar', error);
    }
  }
  conflicts.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'pl') || a.start.localeCompare(b.start));
  return { conflicts, calendarChecked };
}

async function savedStart(interviewId: unknown): Promise<string | null> {
  if (!isUuid(interviewId)) return null;
  const row = (await run('recruitment.interview.saved', db().from('recruitment_interviews').select('starts_at').eq('id', interviewId).maybeSingle())) as Row | null;
  return row ? String(row.starts_at) : null;
}

export async function conflictsFor(body: Record<string, unknown>): Promise<ConflictCheck> {
  const start = await savedStart(body.interviewId);
  const clean = input(() => cleanInterview(body, new Date(), start));
  return checkConflicts(clean, isUuid(body.interviewId) ? body.interviewId : null);
}

// --- saving ---------------------------------------------------------------------------------------------------------

interface CandidateFacts {
  id: string;
  fullName: string | null;
  email: string | null;
  status: CandidateStatus;
  position: string | null;
}

async function candidateFacts(id: string, anyKind = false): Promise<CandidateFacts> {
  const row = (await run('recruitment.interview.candidate', db().from('recruitment_candidates').select('id, full_name, email, status, position_id, kind').eq('id', id).maybeSingle())) as Row | null;
  if (!row) throw new HttpError(404, 'This candidate was not found. Their data may have been deleted.');
  if (!anyKind && row.kind !== 'application') throw new HttpError(400, 'Interviews are for applications only.');
  let position: string | null = null;
  if (row.position_id) {
    const p = (await run('recruitment.interview.position', db().from('recruitment_positions').select('title').eq('id', row.position_id).maybeSingle())) as Row | null;
    position = (p?.title as string | null) ?? null;
  }
  return { id: String(row.id), fullName: (row.full_name as string | null) ?? null, email: (row.email as string | null) ?? null, status: row.status as CandidateStatus, position };
}

const placeText = (i: { mode: InterviewMode; place: string | null; meetingUrl: string | null }) =>
  i.mode === 'onsite' ? (i.place ?? 'Biuro Nutri Partners') : i.meetingUrl ? `Online: ${i.meetingUrl}` : 'Online (link zostanie podany)';

function calendarEvent(clean: CleanInterview, place: string | null, c: CandidateFacts, baseUrl: string, people: string[], scheduledBy: string): CleanCalendarEvent {
  const position = positionForLetter(c.position);
  return {
    title: interviewTitle(c.fullName),
    allDay: false,
    start: clean.startsAt,
    end: clean.endsAt,
    location: clean.mode === 'onsite' ? place : clean.meetingUrl,
    // Everything the participants need, without the candidate's contact details (the calendar is shared).
    description: [
      position ? `Stanowisko: ${position}` : null,
      clean.mode === 'onsite' ? `Forma: w biurze (${place ?? 'Nutri Partners'})` : clean.meetingUrl ? `Forma: online, link do spotkania: ${clean.meetingUrl}` : 'Forma: online (link zostanie podany)',
      `Uczestnicy: ${people.join(', ')}`,
      `Zaplanował(a): ${scheduledBy}`,
      `Karta kandydata (CV, notatki, oceny) w Intranecie: ${baseUrl}/recruitment/${c.id}`,
    ].filter(Boolean).join('\n'),
    everyone: false,
    label: null,
  };
}

type Tell = 'interview' | 'interview_changed' | 'interview_removed' | 'interview_cancelled';

async function tell(baseUrl: string, kind: Tell, ids: string[], actor: { id: string; name: string }, c: CandidateFacts, i: { startsAt: string; endsAt: string; mode: InterviewMode; place: string | null; meetingUrl: string | null }, all: string[], event: CleanCalendarEvent): Promise<void> {
  if (!ids.length) return;
  try {
    const to = await recipients(ids);
    const who = candidateName({ fullName: c.fullName, email: c.email });
    const when = whenInPolish({ allDay: false, start: i.startsAt, end: i.endsAt });
    const where = placeText(i);
    const people = (await recipients(all)).map((p) => p.name).join(', ');
    const link = `/recruitment/${c.id}`;
    const position = positionForLetter(c.position);
    const details: [string, string][] = [['Kandydat', position ? `${who} (${position})` : who], ['Kiedy', when], ['Gdzie', where], ['Uczestnicy', people]];
    const footer = 'Kartę kandydata i CV widzą osoby z dostępem do modułu Recruitment w Intranecie Nutri Partners.';
    const subject = `recruitment:${c.id}`;
    if (kind === 'interview') {
      await notify(baseUrl, {
        module: 'recruitment', kind: 'recruitment.interview', to, actorId: actor.id, subject, link,
        title: `Interview with ${who}`, body: `${when} · ${where}`,
        email: { module: 'Rekrutacja', title: `Rozmowa rekrutacyjna: ${who}`, lead: `${actor.name} dodaje Cię do rozmowy rekrutacyjnej z kandydatem ${who}.`, details, button: 'Otwórz kartę kandydata', links: [{ label: 'Dodaj do mojego kalendarza Google', url: googleCalendarLink(event) }], footer },
      });
    } else if (kind === 'interview_changed') {
      await notify(baseUrl, {
        module: 'recruitment', kind: 'recruitment.interview_changed', to, actorId: actor.id, subject, link,
        title: `Interview moved: ${who}`, body: `${when} · ${where}`,
        email: { module: 'Rekrutacja', title: `Zmiana rozmowy: ${who}`, lead: `${actor.name} zmienia termin lub miejsce rozmowy z kandydatem ${who}.`, details, button: 'Otwórz kartę kandydata', links: [{ label: 'Dodaj nowy termin do mojego kalendarza Google', url: googleCalendarLink(event) }], footer },
      });
    } else if (kind === 'interview_cancelled') {
      await notify(baseUrl, {
        module: 'recruitment', kind: 'recruitment.interview_cancelled', to, actorId: actor.id, subject, link,
        title: `Interview cancelled: ${who}`, body: when,
        email: { module: 'Rekrutacja', title: `Odwołana rozmowa: ${who}`, lead: `${actor.name} odwołuje rozmowę z kandydatem ${who}.`, details: details.slice(0, 3), button: 'Otwórz kartę kandydata', footer },
      });
    } else {
      await notify(baseUrl, { module: 'recruitment', kind: 'recruitment.interview_removed', to, actorId: actor.id, subject, link, title: `You are no longer in the interview with ${who}`, body: `By ${actor.name}.` });
    }
  } catch (error) {
    logError('recruitment.interview.notify', error, { kind });
  }
}

/** The event in the company calendar: added, changed or (when it was deleted in Google) added again. Never throws. */
async function writeEvent(eventId: string | null, event: CleanCalendarEvent, author: { id: string; name: string }, baseUrl: string, guests: string[]): Promise<string | null> {
  if (!interviewsInCalendar()) return eventId;
  try {
    if (eventId) {
      try {
        await updateEvent(eventId, event, author, baseUrl, null, guests);
        return eventId;
      } catch (error) {
        logError('recruitment.interview.calendar.update', error);
      }
    }
    return (await createEvent(event, author, baseUrl, null, guests))?.id ?? null;
  } catch (error) {
    logError('recruitment.interview.calendar', error);
    return eventId;
  }
}

/**
 * interview.save { candidateId, interviewId?, date, time, duration, mode, officeId?, meetingUrl?, people }
 * → { id, conflicts }. A new interview moves a New or Screening candidate to Interview.
 */
export async function saveInterview(body: Record<string, unknown>, person: Person, baseUrl: string): Promise<{ id: string; status: CandidateStatus | null }> {
  if (!isUuid(body.candidateId)) throw new HttpError(400, 'Candidate ID is invalid.');
  const start = await savedStart(body.interviewId);
  const clean = input(() => cleanInterview(body, new Date(), start));
  const c = await candidateFacts(body.candidateId);
  const actor = { id: person.id, name: personName(person) };

  let place: string | null = null;
  if (clean.officeId) {
    const office = (await run('recruitment.interview.office', db().from('offices').select('name, address').eq('id', clean.officeId).maybeSingle())) as Row | null;
    if (!office) throw new HttpError(400, 'This office was not found.');
    place = officePlace({ name: String(office.name), address: String(office.address ?? '') });
  }
  const active = await recipients(clean.people);
  if (active.length !== clean.people.length) throw new HttpError(400, 'Some of the participants no longer have an account.');
  const guestNames = clean.people.map((id) => active.find((p) => p.id === id)!.name);

  let id: string;
  let before: Row | null = null;
  let peopleBefore: string[] = [];
  if (body.interviewId !== undefined && body.interviewId !== null) {
    if (!isUuid(body.interviewId)) throw new HttpError(400, 'Interview ID is invalid.');
    before = (await run('recruitment.interview.before', db().from('recruitment_interviews').select(INTERVIEW_COLUMNS).eq('id', body.interviewId).maybeSingle())) as Row | null;
    if (!before || before.candidate_id !== c.id) throw new HttpError(404, 'This interview was not found.');
    if (before.status !== 'scheduled') throw new HttpError(400, 'This interview was cancelled. Schedule a new one.');
    id = body.interviewId;
    peopleBefore = ((await run('recruitment.interview.before.people', db().from('recruitment_interview_people').select('user_id').eq('interview_id', id))) as Row[]).map((r) => String(r.user_id));
  } else {
    const row = (await run(
      'recruitment.interview.add',
      db().from('recruitment_interviews').insert({ candidate_id: c.id, starts_at: clean.startsAt, ends_at: clean.endsAt, mode: clean.mode, office_id: clean.officeId, place, meeting_url: clean.meetingUrl, created_by: person.id }).select('id').single(),
    )) as Row;
    id = String(row.id);
  }

  // The calendar event (its author stays the one who scheduled the interview).
  const authorId = (before?.created_by as string | null) ?? person.id;
  const author = authorId === person.id ? actor : { id: authorId, name: (await recipients([authorId]))[0]?.name ?? actor.name };
  const event = calendarEvent(clean, place, c, baseUrl, guestNames, author.name);
  const eventId = await writeEvent((before?.event_id as string | null) ?? null, event, author, baseUrl, guestNames);

  const moved = before ? interviewChanges(
    { startsAt: String(before.starts_at), endsAt: String(before.ends_at), mode: before.mode as InterviewMode, officeId: (before.office_id as string | null) ?? null, meetingUrl: (before.meeting_url as string | null) ?? null },
    clean,
  ) : [];
  // A new time or place must be confirmed again by the candidate (stage 3b).
  const answer = moved.length ? { candidate_answer: null, candidate_note: null, candidate_answered_at: null } : {};
  const patch = { starts_at: clean.startsAt, ends_at: clean.endsAt, mode: clean.mode, office_id: clean.officeId, place, meeting_url: clean.meetingUrl, event_id: eventId, updated_at: new Date().toISOString(), ...answer };
  await run('recruitment.interview.update', db().from('recruitment_interviews').update(patch).eq('id', id));
  // A new time answers the candidate's request for another one (the to-do of the participants is done).
  if (moved.length) await resolveTodos(`recruitment-interview:${id}`, actor);

  // The participants: those who stay keep their ratings.
  const added = clean.people.filter((p) => !peopleBefore.includes(p));
  const gone = peopleBefore.filter((p) => !clean.people.includes(p));
  if (gone.length) await run('recruitment.interview.people.remove', db().from('recruitment_interview_people').delete().eq('interview_id', id).in('user_id', gone));
  if (added.length) await run('recruitment.interview.people.add', db().from('recruitment_interview_people').insert(added.map((user_id) => ({ interview_id: id, user_id }))));

  if (eventId) {
    try {
      const allowed = new Set((await invitablePeople()).map((p) => p.id));
      await changeGuests(eventId, clean.people.filter((p) => allowed.has(p)), person.id);
    } catch (error) {
      logError('recruitment.interview.invites', error);
    }
  }

  let status: CandidateStatus | null = null;
  if (!before) {
    await logEvent(c.id, person.id, 'interview', { at: clean.startsAt, mode: clean.mode });
    if (c.status === 'new' || c.status === 'screening') {
      await run('recruitment.interview.status', db().from('recruitment_candidates').update({ status: 'interview', closed_at: null, warned_at: null, updated_at: new Date().toISOString() }).eq('id', c.id));
      await logEvent(c.id, person.id, 'status', { to: 'interview' });
      status = 'interview';
    }
    await tell(baseUrl, 'interview', clean.people, actor, c, { ...clean, place }, clean.people, event);
  } else {
    const changes = moved;
    await logEvent(c.id, person.id, 'interview_changed', { at: clean.startsAt, mode: clean.mode });
    if (changes.length) await tell(baseUrl, 'interview_changed', clean.people.filter((p) => !added.includes(p)), actor, c, { ...clean, place }, clean.people, event);
    await tell(baseUrl, 'interview', added, actor, c, { ...clean, place }, clean.people, event);
    await tell(baseUrl, 'interview_removed', gone, actor, c, { ...clean, place }, clean.people, event);
  }
  return { id, status };
}

/** interview.cancel { id }: the participants are told; the event leaves the company calendar. */
export async function cancelInterview(id: unknown, person: Person, baseUrl: string): Promise<void> {
  if (!isUuid(id)) throw new HttpError(400, 'Interview ID is invalid.');
  const row = (await run('recruitment.interview.cancel.row', db().from('recruitment_interviews').select(INTERVIEW_COLUMNS).eq('id', id).maybeSingle())) as Row | null;
  if (!row) throw new HttpError(404, 'This interview was not found.');
  if (row.status !== 'scheduled') return;
  // The candidate first (any kind: the card may have become "Other e-mail"), so a failure changes nothing.
  const c = await candidateFacts(String(row.candidate_id), true);
  await run('recruitment.interview.cancel', db().from('recruitment_interviews').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', id));
  await dropEvent((row.event_id as string | null) ?? null);
  await resolveTodos(`recruitment-interview:${id}`, { name: personName(person) });
  const people = ((await run('recruitment.interview.cancel.people', db().from('recruitment_interview_people').select('user_id').eq('interview_id', id))) as Row[]).map((r) => String(r.user_id));
  await logEvent(c.id, person.id, 'interview_cancelled', { at: String(row.starts_at) });
  const i = { startsAt: String(row.starts_at), endsAt: String(row.ends_at), mode: row.mode as InterviewMode, place: (row.place as string | null) ?? null, meetingUrl: (row.meeting_url as string | null) ?? null };
  const event = calendarEvent({ ...i, officeId: null, people }, i.place, c, baseUrl, [], personName(person));
  await tell(baseUrl, 'interview_cancelled', people, { id: person.id, name: personName(person) }, c, i, people, event);
}

/** interview.rate { id, rating, note? }: only a participant, once the interview has started. */
export async function rateInterview(id: unknown, body: Record<string, unknown>, person: Person, now = new Date()): Promise<void> {
  if (!isUuid(id)) throw new HttpError(400, 'Interview ID is invalid.');
  const score = input(() => cleanScore(body));
  const row = (await run('recruitment.interview.rate.row', db().from('recruitment_interviews').select('candidate_id, starts_at, status').eq('id', id).maybeSingle())) as Row | null;
  if (!row) throw new HttpError(404, 'This interview was not found.');
  if (row.status !== 'scheduled') throw new HttpError(400, 'This interview was cancelled.');
  if (new Date(String(row.starts_at)).getTime() > now.getTime()) throw new HttpError(400, 'You can rate the interview once it has started.');
  const updated = (await run(
    'recruitment.interview.rate',
    db().from('recruitment_interview_people').update({ rating: score.rating, note: score.note, rated_at: now.toISOString() }).eq('interview_id', id).eq('user_id', person.id).select('user_id'),
  )) as Row[];
  if (!updated.length) throw new HttpError(403, 'Only the participants rate the interview.');
  await logEvent(String(row.candidate_id), person.id, 'interview_rated', { rating: score.rating });
}

async function dropEvent(eventId: string | null): Promise<void> {
  if (!eventId) return;
  try {
    await dropGuests(eventId);
    if (interviewsInCalendar()) await deleteEvent(eventId);
  } catch (error) {
    logError('recruitment.interview.calendar.delete', error);
  }
}

/** Before a candidate is deleted: their interviews leave the company calendar (the rows go with the candidate). */
export async function dropCandidateInterviews(candidateId: string): Promise<void> {
  const rows = (await run('recruitment.interviews.drop', db().from('recruitment_interviews').select('event_id').eq('candidate_id', candidateId).not('event_id', 'is', null))) as Row[];
  for (const r of rows) await dropEvent(String(r.event_id));
}

// --- the candidate's answer (stage 3b, public page /interview/<token>) ----------------------------------------------

async function byToken(token: unknown): Promise<Row> {
  if (!isInviteToken(token)) throw new HttpError(404, 'This link is not valid. / Ten link jest nieprawidłowy.');
  const row = (await run('recruitment.invite', db().from('recruitment_interviews').select(`${INTERVIEW_COLUMNS}, candidate_token`).eq('candidate_token', token).maybeSingle())) as Row | null;
  if (!row) throw new HttpError(404, 'This link is no longer valid. / Ten link jest już nieaktualny.');
  return row;
}

function invite(row: Row, now = new Date()): InterviewInvite {
  const i = { startsAt: String(row.starts_at), endsAt: String(row.ends_at), mode: row.mode as InterviewMode, place: (row.place as string | null) ?? null, meetingUrl: (row.meeting_url as string | null) ?? null };
  const facts = interviewFacts(i);
  return {
    date: facts.date,
    time: facts.time,
    mode: i.mode,
    place: i.place,
    meetingUrl: i.meetingUrl,
    state: row.status === 'cancelled' ? 'cancelled' : new Date(i.endsAt).getTime() <= now.getTime() ? 'over' : 'scheduled',
    answer: (row.candidate_answer as CandidateAnswer | null) ?? null,
    note: (row.candidate_note as string | null) ?? null,
  };
}

/** GET: the time and place of the interview behind the link (nothing else about the candidate). */
export async function publicInvite(token: unknown): Promise<InterviewInvite> {
  return invite(await byToken(token));
}

/** POST { token, answer, note? }: saved on the interview; the participants (and who scheduled it) are told. */
export async function answerInvite(body: Record<string, unknown>, baseUrl: string): Promise<InterviewInvite> {
  const row = await byToken(body.token);
  const state = invite(row);
  if (state.state !== 'scheduled') throw new HttpError(400, state.state === 'cancelled' ? 'This interview was cancelled. / Ta rozmowa została odwołana.' : 'This interview is over. / Ta rozmowa już się odbyła.');
  const answer = input(() => cleanAnswer(body));
  const saved = (await run(
    'recruitment.invite.answer',
    db().from('recruitment_interviews').update({ candidate_answer: answer.answer, candidate_note: answer.note, candidate_answered_at: new Date().toISOString() }).eq('id', row.id).select(`${INTERVIEW_COLUMNS}, candidate_token`).single(),
  )) as Row;
  const c = await candidateFacts(String(row.candidate_id));
  await logEvent(c.id, null, 'candidate_answer', { answer: answer.answer });
  try {
    const people = ((await run('recruitment.invite.people', db().from('recruitment_interview_people').select('user_id').eq('interview_id', row.id))) as Row[]).map((r) => String(r.user_id));
    const ids = [...new Set([...people, ...(row.created_by ? [String(row.created_by)] : [])])];
    const who = candidateName({ fullName: c.fullName, email: c.email });
    const when = whenInPolish({ allDay: false, start: String(row.starts_at), end: String(row.ends_at) });
    const link = `/recruitment/${c.id}`;
    if (answer.answer === 'confirmed') {
      await resolveTodos(`recruitment-interview:${row.id}`, { name: who });
      await notify(baseUrl, { module: 'recruitment', kind: 'recruitment.candidate_confirmed', to: await recipients(ids), subject: `recruitment:${c.id}`, link, title: `${who} confirmed the interview`, body: when });
    } else {
      await notify(baseUrl, {
        module: 'recruitment', kind: 'recruitment.candidate_reschedule', to: await recipients(ids), subject: `recruitment-interview:${row.id}`, link,
        title: `${who} asks for another interview time`, body: answer.note ?? when,
        email: { module: 'Rekrutacja', title: `Prośba o inny termin: ${who}`, lead: `Kandydat ${who} prosi o inny termin rozmowy.`, details: [['Obecny termin', when]], comment: answer.note, button: 'Otwórz kartę kandydata', footer: 'Dostajesz tę wiadomość, bo bierzesz udział w tej rozmowie rekrutacyjnej albo ją zaplanowałeś(-aś).' },
      });
    }
  } catch (error) {
    logError('recruitment.invite.notify', error);
  }
  return invite(saved);
}
