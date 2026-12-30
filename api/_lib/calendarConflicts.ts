// Clashes in the calendar (Paweł 30.12.2026): what the given people already have at a time. One check for interviews
// (Recruitment), company events, meetings with clients and requests for leave. It reads interviews, meetings with
// clients, Leave and the company's Google Calendar. People who do not see all of it get "Busy" instead of a title.

import { daysRange, overlaps, touchedDays, type CalendarConflict, type ConflictCheck } from '../../shared/calendarConflicts.js';
import { guestsOf, recipients } from './calendarInvites.js';
import { calendarConfig, listEvents } from './googleCalendar.js';
import { logError } from './monitoring.js';
import { db } from './supabase.js';

type Row = Record<string, unknown>;

async function rows(where: string, query: PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw Object.assign(new Error(`${where} failed (${error.code ?? 'unknown'})`), { code: error.code });
  return (data as Row[] | null) ?? [];
}

const LEAVE_TITLES: Record<string, string> = { business_trip: 'Business trip', remote_work: 'Remote work' };

export interface ConflictQuery {
  startsAt: string;
  endsAt: string;
  /** Whose calendars to look at (profiles ids). */
  people: string[];
  /** Remote work clashes only with something on site. */
  onsite: boolean;
  /** What is being changed, so it does not clash with itself. */
  exclude?: { interview?: string | null; event?: string | null; meeting?: string | null };
  /** Without it every title shows (recruiters). Else: only what this person may see, the rest is "Busy". */
  viewer?: { id: string; full: boolean };
  /** Leave out Leave (a request for leave has its own check). */
  withoutLeave?: boolean;
  /** Leave out events for the whole company (an all-day event, a request for leave). */
  withoutCompany?: boolean;
}

export async function findConflicts(q: ConflictQuery): Promise<ConflictCheck> {
  const ids = q.people;
  const conflicts: CalendarConflict[] = [];
  const nameOf = new Map((await recipients(ids)).map((p) => [p.id, p.name]));
  const add = (userId: string, c: Omit<CalendarConflict, 'userId' | 'name'>) => conflicts.push({ userId, name: nameOf.get(userId) ?? null, ...c });
  const detailed = !q.viewer || q.viewer.full;

  // Interviews (not the one being changed, also when its event in the company calendar is).
  const interviews = await rows(
    'conflicts.interviews',
    db().from('recruitment_interviews').select('id, starts_at, ends_at, event_id').eq('status', 'scheduled').lt('starts_at', q.endsAt).gt('ends_at', q.startsAt),
  );
  let ownEvent = q.exclude?.event ?? null;
  if (q.exclude?.interview && !ownEvent) {
    const [own] = await rows('conflicts.own', db().from('recruitment_interviews').select('event_id').eq('id', q.exclude.interview).limit(1));
    ownEvent = (own?.event_id as string | null) ?? null;
  }
  const others = interviews.filter((i) => i.id !== q.exclude?.interview && (!ownEvent || i.event_id !== ownEvent));
  const interviewEvents = new Set(others.map((o) => o.event_id as string | null).filter((e): e is string => Boolean(e)));
  if (others.length && ids.length) {
    const taken = await rows(
      'conflicts.interviewPeople',
      db().from('recruitment_interview_people').select('interview_id, user_id').in('interview_id', others.map((o) => String(o.id))).in('user_id', ids),
    );
    for (const t of taken) {
      const o = others.find((x) => x.id === t.interview_id)!;
      const title = detailed || q.viewer?.id === t.user_id ? 'Another interview' : 'Busy';
      add(String(t.user_id), { kind: 'interview', title, start: String(o.starts_at), end: String(o.ends_at), allDay: false });
    }
  }

  // Meetings with clients.
  if (ids.length) {
    const taken = (await rows(
      'conflicts.meetings',
      db().from('client_meeting_traders').select('user_id, meeting:client_meetings!inner(id, client, starts_at, ends_at)').in('user_id', ids).lt('meeting.starts_at', q.endsAt).gt('meeting.ends_at', q.startsAt),
    )) as { user_id: string; meeting: { id: string; client: string; starts_at: string; ends_at: string } }[];
    for (const { user_id, meeting } of taken) {
      if (meeting.id === q.exclude?.meeting) continue;
      const title = detailed || q.viewer?.id === user_id ? `Meeting with ${meeting.client}` : 'Meeting with a client';
      add(user_id, { kind: 'meeting', title, start: meeting.starts_at, end: meeting.ends_at, allDay: false });
    }
  }

  // Leave, business trips and (for something on site) remote work.
  if (ids.length && !q.withoutLeave) {
    const days = touchedDays(q.startsAt, q.endsAt);
    const leave = await rows(
      'conflicts.leave',
      db().from('leave_requests').select('user_id, type, start_date, end_date, status').in('user_id', ids).in('status', ['approved', 'pending']).lte('start_date', days.last).gte('end_date', days.first),
    );
    for (const l of leave) {
      const remote = l.type === 'remote_work';
      if (remote && !q.onsite) continue;
      const mine = q.viewer?.id === l.user_id;
      // A request still waiting is between the person and their manager.
      if (l.status === 'pending' && !detailed && !mine) continue;
      const range = daysRange(String(l.start_date), String(l.end_date));
      const what = detailed || mine || remote ? (LEAVE_TITLES[String(l.type)] ?? 'Absent') : 'Absent';
      add(String(l.user_id), { kind: remote ? 'remote' : 'leave', title: `${what}${l.status === 'pending' ? ' (request waiting)' : ''}`, start: range.start, end: range.end, allDay: true });
    }
  }

  // The company calendar (production; elsewhere it is not set up).
  let calendarChecked = false;
  if (calendarConfig()) {
    try {
      const events = (await listEvents(q.startsAt, q.endsAt)) ?? [];
      calendarChecked = true;
      const range = (e: { allDay: boolean; start: string; end: string }) => (e.allDay ? { start: daysRange(e.start, e.start).start, end: daysRange(e.end, e.end).start } : { start: e.start, end: e.end });
      const relevant = events.filter((e) => {
        const key = e.series ?? e.id;
        if (key === ownEvent || e.id === ownEvent || interviewEvents.has(key) || interviewEvents.has(e.id)) return false;
        const { start, end } = range(e);
        return overlaps(q.startsAt, q.endsAt, start, end);
      });
      const guests = await guestsOf(relevant.map((e) => e.series ?? e.id));
      for (const e of relevant) {
        const invited = (guests.get(e.series ?? e.id) ?? []).filter((g) => g.response !== 'not_going').map((g) => g.id);
        const who = new Set(invited);
        if (e.createdBy) who.add(e.createdBy);
        const visible = detailed || e.everyone || invited.includes(q.viewer!.id) || e.createdBy === q.viewer!.id;
        const hit = ids.filter((id) => who.has(id));
        for (const id of hit) add(id, { kind: 'event', title: visible ? e.title : 'Busy', ...range(e), allDay: e.allDay });
        if (!hit.length && e.everyone && !q.withoutCompany) conflicts.push({ userId: null, name: null, kind: 'company', title: e.title, ...range(e), allDay: e.allDay });
      }
    } catch (error) {
      logError('calendar.conflicts', error);
    }
  }
  conflicts.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'pl') || a.start.localeCompare(b.start));
  return { conflicts, calendarChecked };
}
