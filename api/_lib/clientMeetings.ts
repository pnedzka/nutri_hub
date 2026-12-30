// Meetings with clients (Paweł 30.12.2026, shared/clientMeetings.ts), served by api/people.ts:
//
//   GET    ?resource=dashboard&widget=meetings                          → { people, clients } for the form
//   POST   ?resource=dashboard&widget=meetings { ClientMeetingForm }    → { meeting }   (Add client meeting)
//   POST   … { action: 'check', id?, ...ClientMeetingForm }             → ConflictCheck (clashes, and `blocked`)
//   POST   … { action: 'held', id, held }                               → { meeting }   ("It took place")
//   POST   … { action: 'leave', id }                                    → { ok }        (a trader added by someone else)
//   PATCH  … { id, ...ClientMeetingForm }                               → { meeting }
//   DELETE … { id }                                                     → { ok }
//
// The same meeting is never kept twice: the database refuses two meetings of one trader, or with one client, at the
// same time (exclusion constraints, db/schema.sql), and `blockOf` says why and what to do. Clients' names stay out of
// the logs and Sentry.

import { ClientMeetingError, MEETING_BACK_DAYS, addsClientMeetings, cleanClientMeeting, isTrade, meetingRights, sameClient, type ClientMeeting, type CleanClientMeeting, type MeetingMode } from '../../shared/clientMeetings.js';
import type { ConflictCheck } from '../../shared/calendarConflicts.js';
import { dayOf, dayStart, seesFullCalendar, shiftDay, type CalendarItem, type CalendarPerson } from '../../shared/dashboard.js';
import { isUuid } from '../../shared/profile.js';
import { requireUser } from './auth.js';
import { findConflicts } from './calendarConflicts.js';
import { recipients, whenInPolish } from './calendarInvites.js';
import { centralDb } from './central.js';
import { HttpError, appUrl, handle, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { notify } from './notifications.js';
import { db } from './supabase.js';

export const isMeetingsRequest = (request: Request) => new URL(request.url).searchParams.get('widget') === 'meetings';

const COLUMNS = 'id, created_by, client, client_people, mode, place, starts_at, ends_at, note, held_at, created_at, client_meeting_traders(user_id, profiles(full_name, email))';

interface MeetingRow {
  id: string;
  created_by: string;
  client: string;
  client_people: string;
  mode: MeetingMode;
  place: string;
  starts_at: string;
  ends_at: string;
  note: string | null;
  held_at: string | null;
  created_at: string;
  client_meeting_traders: { user_id: string; profiles: { full_name: string | null; email: string | null } | null }[];
}

const failed = (where: string, error: { code?: string }) => Object.assign(new Error(`${where} failed (${error.code ?? 'unknown'})`), { code: error.code });

function toMeeting(r: MeetingRow): ClientMeeting {
  const traders = r.client_meeting_traders
    .map((t) => ({ id: t.user_id, name: t.profiles?.full_name?.trim() || t.profiles?.email || 'Former user' }))
    .sort((a, b) => Number(b.id === r.created_by) - Number(a.id === r.created_by) || a.name.localeCompare(b.name, 'pl'));
  return {
    id: r.id,
    client: r.client,
    clientPeople: r.client_people,
    mode: r.mode,
    place: r.place,
    startsAt: new Date(r.starts_at).toISOString(),
    endsAt: new Date(r.ends_at).toISOString(),
    note: r.note,
    traders,
    createdBy: r.created_by,
    heldAt: r.held_at,
    addedLater: Date.parse(r.created_at) > Date.parse(r.ends_at),
  };
}

/** The meetings that overlap [from, to); `userId`: only those this trader takes part in. */
export async function meetingsBetween(from: string, to: string, userId?: string): Promise<ClientMeeting[]> {
  let query = db().from('client_meetings').select(COLUMNS).lt('starts_at', to).gt('ends_at', from).order('starts_at').limit(1000);
  if (userId) {
    const { data: mine, error } = await db().from('client_meeting_traders').select('meeting_id').eq('user_id', userId).overlaps('during', `[${from},${to})`);
    if (error) throw failed('meetings.mine', error);
    if (!mine?.length) return [];
    query = query.in('id', mine.map((m) => String(m.meeting_id)));
  }
  const { data, error } = await query;
  if (error) throw failed('meetings.list', error);
  return ((data ?? []) as unknown as MeetingRow[]).map(toMeeting);
}

async function meetingById(id: unknown): Promise<ClientMeeting> {
  const clean = typeof id === 'string' ? id.replace(/^meeting-/, '') : '';
  if (!isUuid(clean)) throw new HttpError(400, 'The meeting is invalid.');
  const { data, error } = await db().from('client_meetings').select(COLUMNS).eq('id', clean).maybeSingle();
  if (error) throw failed('meetings.one', error);
  if (!data) throw new HttpError(404, 'This meeting is no longer in the calendar.');
  return toMeeting(data as unknown as MeetingRow);
}

/** The active traders (department Trade), by name: who can be added to a meeting. */
export async function traders(): Promise<CalendarPerson[]> {
  const { data, error } = await db().from('profiles').select('id, full_name, email, department').is('deactivated_at', null);
  if (error) throw failed('meetings.traders', error);
  return (data ?? [])
    .filter((p) => isTrade(p.department as string | null))
    .map((p) => ({ id: String(p.id), name: (p.full_name as string | null)?.trim() || String(p.email) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

/** The meetings in the calendar: one's own; for administrators and "Full calendar" all of them. */
export async function meetingItems(viewer: { id: string; role: 'admin' | 'user'; apps: readonly string[] }, from: string, to: string): Promise<CalendarItem[]> {
  const list = await meetingsBetween(dayStart(from), dayStart(shiftDay(to, 1)), seesFullCalendar(viewer) ? undefined : viewer.id);
  return list.map((m) => ({
    id: `meeting-${m.id}`,
    kind: 'meeting' as const,
    title: m.client,
    detail: m.traders.map((t) => t.name).join(', '),
    start: m.startsAt,
    end: m.endsAt,
    allDay: false,
    location: m.mode === 'in_person' ? m.place : null,
    meeting: m,
  }));
}

async function person(request: Request) {
  const user = await requireUser(request);
  const { data, error } = await db().from('profiles').select('full_name, department').eq('id', user.id).maybeSingle();
  if (error) throw failed('meetings.me', error);
  const me = { id: user.id, email: user.email, role: user.role, apps: user.apps, department: (data?.department as string | null) ?? null, name: (data?.full_name as string | null)?.trim() || user.email };
  if (!addsClientMeetings(me)) throw new HttpError(403, 'Meetings with clients are for the Trade department.');
  return me;
}

/** Names of the trader's clients for the form (own and those they sold to); without the central database none. */
async function clientNames(email: string): Promise<string[]> {
  try {
    const { data, error } = await centralDb().schema('dashboard_api').rpc('trader_clients', { p_email: email });
    if (error) throw failed('meetings.clients', error);
    return ((data as string[] | null) ?? []).sort((a, b) => a.localeCompare(b, 'pl'));
  } catch (error) {
    logError('meetings.clients', error);
    return [];
  }
}

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Warsaw' });
const span = (m: Pick<ClientMeeting, 'startsAt' | 'endsAt'>) => `${TIME.format(new Date(m.startsAt))}–${TIME.format(new Date(m.endsAt))}`;
const list = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/**
 * Why the meeting cannot be saved at this time: the same client is already in a meeting then (someone added it), or one
 * of its traders is. null = nothing in the way. Pure, tested in clientMeetings.test.ts.
 */
export function blockOf(clean: Pick<CleanClientMeeting, 'client'>, people: string[], me: string, atThatTime: ClientMeeting[]): string | null {
  const same = atThatTime.find((m) => sameClient(m.client, clean.client));
  if (same) {
    if (same.traders.some((t) => t.id === me)) {
      const author = same.traders.find((t) => t.id === same.createdBy);
      return same.createdBy === me || !author
        ? `You already have a meeting with this client at this time (${span(same)}). Edit that one instead.`
        : `${author.name} has already added this meeting (${span(same)}) with you on it. It counts for both of you, so there is nothing more to add.`;
    }
    const names = list(same.traders.map((t) => t.name));
    return `${names} already ${same.traders.length === 1 ? 'has' : 'have'} a meeting with this client at this time (${span(same)}). If you took part too, ask to be added to that meeting: it then counts for both of you.`;
  }
  for (const m of atThatTime) {
    const busy = m.traders.find((t) => people.includes(t.id));
    if (!busy) continue;
    return busy.id === me
      ? `You already have a meeting with ${m.client} at this time (${span(m)}). Choose another time.`
      : `${busy.name} already has a meeting with a client at this time (${span(m)}). Choose another time or take them off this meeting.`;
  }
  return null;
}

type Me = Awaited<ReturnType<typeof person>>;

const cleanForm = (body: unknown, authorId: string): CleanClientMeeting => {
  try {
    return cleanClientMeeting(body, authorId);
  } catch (error) {
    if (error instanceof ClientMeetingError) throw new HttpError(400, error.message);
    throw error;
  }
};

async function blockNow(clean: CleanClientMeeting, people: string[], me: string, exceptId: string | null): Promise<string | null> {
  return blockOf(clean, people, me, (await meetingsBetween(clean.startsAt, clean.endsAt)).filter((m) => m.id !== exceptId));
}

async function check(me: Me, body: Record<string, unknown>): Promise<ConflictCheck> {
  const current = body.id ? await meetingById(body.id) : null;
  if (current && !meetingRights(current, me).edit) throw new HttpError(403, 'Only the person who added the meeting can change it.');
  const clean = cleanForm(body, me.id);
  const people = [me.id, ...clean.traders];
  // The names of other people's clashes only for the traders one can add.
  const allowed = new Set([me.id, ...(await traders()).map((t) => t.id)]);
  if (people.some((id) => !allowed.has(id))) throw new HttpError(400, 'Only people from Trade can be added to a meeting with a client.');
  const day = dayOf(new Date(clean.startsAt));
  const [found, sameDay] = await Promise.all([
    findConflicts({ startsAt: clean.startsAt, endsAt: clean.endsAt, people, onsite: false, exclude: { meeting: current?.id }, viewer: { id: me.id, full: seesFullCalendar(me) } }),
    meetingsBetween(dayStart(day), dayStart(shiftDay(day, 1))),
  ]);
  const rest = sameDay.filter((m) => m.id !== current?.id);
  const now = rest.filter((m) => m.startsAt < clean.endsAt && clean.startsAt < m.endsAt);
  const blocked = blockOf(clean, people, me.id, now);
  // The same client on the same day at another hour may be the same meeting: a warning.
  const twice = rest.filter((m) => !now.includes(m) && sameClient(m.client, clean.client));
  const conflicts = [
    // What blocks is said once, in `blocked`.
    ...found.conflicts.filter((c) => c.kind !== 'meeting'),
    ...twice.map((m) => ({ userId: m.traders[0]?.id ?? null, name: list(m.traders.map((t) => t.name)), kind: 'meeting' as const, title: 'a meeting with this client on the same day', start: m.startsAt, end: m.endsAt, allDay: false })),
  ];
  return { ...found, conflicts, blocked };
}

async function save(me: Me, body: Record<string, unknown>, baseUrl: string): Promise<ClientMeeting> {
  const before = body.id ? await meetingById(body.id) : null;
  if (before && before.createdBy !== me.id) throw new HttpError(403, 'Only the person who added the meeting can change it.');
  if (before?.heldAt) throw new HttpError(409, 'This meeting is marked as “It took place”. Take the mark off to change it.');
  const clean = cleanForm(body, me.id);
  const allowed = new Set((await traders()).map((t) => t.id));
  // Someone who has left Trade since stays on a meeting that already has them.
  const known = new Set(before?.traders.map((t) => t.id));
  if (clean.traders.some((id) => !allowed.has(id) && !known.has(id))) throw new HttpError(400, 'Only people from Trade can be added to a meeting with a client.');
  const people = [me.id, ...clean.traders];
  const block = await blockNow(clean, people, me.id, before?.id ?? null);
  if (block) throw new HttpError(409, block);
  const { data, error } = await db().rpc('save_client_meeting', {
    p_id: before?.id ?? null,
    p_actor: me.id,
    p_client: clean.client,
    p_client_key: clean.clientKey,
    p_client_people: clean.clientPeople,
    p_mode: clean.mode,
    p_place: clean.place,
    p_starts: clean.startsAt,
    p_ends: clean.endsAt,
    p_note: clean.note,
    p_traders: people,
  });
  if (error?.code === '23P01') {
    // Someone saved theirs a moment ago.
    throw new HttpError(409, (await blockNow(clean, people, me.id, before?.id ?? null)) ?? 'Someone has just added a meeting at this time. Check the calendar and try again.');
  }
  if (error) throw failed('meetings.save', error);
  if (!data) throw new HttpError(409, 'This meeting has changed in the meantime. Open it again.');
  const meeting = await meetingById(data);
  const old = new Set(before?.traders.map((t) => t.id));
  const added = clean.traders.filter((id) => !old.has(id));
  const gone = [...old].filter((id) => !people.includes(id));
  await tell(baseUrl, meeting, me, added, 'added');
  await tell(baseUrl, meeting, me, gone, 'removed');
  if (before && (before.startsAt !== meeting.startsAt || before.endsAt !== meeting.endsAt || before.place !== meeting.place)) {
    await tell(baseUrl, meeting, me, clean.traders.filter((id) => old.has(id)), 'changed');
  }
  return meeting;
}

const NEWS = {
  added: { title: (who: string, m: ClientMeeting) => `${who} added you to a meeting with ${m.client}`, pl: 'Spotkanie z klientem', lead: (who: string, m: ClientMeeting) => `${who} dodał(a) Cię do spotkania z klientem ${m.client}. Spotkanie liczy się Wam obojgu, nie dodawaj go drugi raz.` },
  changed: { title: (who: string, m: ClientMeeting) => `${who} changed the meeting with ${m.client}`, pl: 'Zmiana spotkania z klientem', lead: (who: string, m: ClientMeeting) => `${who} zmienił(a) termin albo miejsce spotkania z klientem ${m.client}.` },
  removed: { title: (who: string, m: ClientMeeting) => `${who} took you off the meeting with ${m.client}`, pl: 'Nie bierzesz udziału w spotkaniu', lead: (who: string, m: ClientMeeting) => `${who} usunął/usunęła Cię ze spotkania z klientem ${m.client}.` },
  cancelled: { title: (who: string, m: ClientMeeting) => `${who} deleted the meeting with ${m.client}`, pl: 'Spotkanie z klientem odwołane', lead: (who: string, m: ClientMeeting) => `${who} usunął/usunęła z kalendarza spotkanie z klientem ${m.client}.` },
  left: { title: (who: string, m: ClientMeeting) => `${who} is not at the meeting with ${m.client}`, pl: 'Zmiana składu spotkania', lead: (who: string, m: ClientMeeting) => `${who} wypisał(a) się ze spotkania z klientem ${m.client}.` },
} as const;

/** The bell and an e-mail to the other traders of a meeting. */
async function tell(baseUrl: string, m: ClientMeeting, who: { id: string; name: string }, ids: string[], what: keyof typeof NEWS): Promise<void> {
  if (!ids.length) return;
  try {
    const news = NEWS[what];
    const off = what === 'removed' || what === 'cancelled';
    await notify(baseUrl, {
      module: 'calendar',
      kind: `calendar.meeting_${what}`,
      to: await recipients(ids),
      actorId: who.id,
      subject: `meeting:${m.id}`,
      title: news.title(who.name, m),
      body: m.place,
      link: off ? '/calendar' : `/calendar?event=meeting-${m.id}&day=${dayOf(new Date(m.startsAt))}`,
      email: {
        module: 'Kalendarz',
        title: `${news.pl}: ${m.client}`,
        lead: news.lead(who.name, m),
        details: [
          ['Kiedy', whenInPolish({ allDay: false, start: m.startsAt, end: m.endsAt })],
          [m.mode === 'video' ? 'Wideo' : 'Gdzie', m.place],
          ['Po stronie klienta', m.clientPeople],
          ['Od nas', m.traders.map((t) => t.name).join(', ')],
        ],
        button: 'Otwórz kalendarz',
        footer: 'Dostajesz tę wiadomość, bo chodzi o spotkanie z klientem, na którym jesteś wpisany(-a) w Intranecie Nutri Partners.',
      },
    });
  } catch (error) {
    logError('meetings.notify', error);
  }
}

async function hold(me: Me, body: Record<string, unknown>): Promise<ClientMeeting> {
  const m = await meetingById(body.id);
  if (!m.traders.some((t) => t.id === me.id)) throw new HttpError(403, 'Only a trader who takes part can mark this meeting.');
  if (typeof body.held !== 'boolean') throw new HttpError(400, 'Say whether the meeting took place.');
  if (!meetingRights(m, me).hold) throw new HttpError(409, 'This meeting has not started yet.');
  const { error } = await db().from('client_meetings').update({ held_at: body.held ? new Date().toISOString() : null, held_by: body.held ? me.id : null }).eq('id', m.id);
  if (error) throw failed('meetings.held', error);
  return meetingById(m.id);
}

async function leaveMeeting(me: Me, body: Record<string, unknown>, baseUrl: string): Promise<void> {
  const m = await meetingById(body.id);
  if (!meetingRights(m, me).leave) throw new HttpError(409, m.heldAt ? 'This meeting is marked as “It took place”. Take the mark off first.' : 'You cannot take yourself off this meeting.');
  const { error } = await db().from('client_meeting_traders').delete().eq('meeting_id', m.id).eq('user_id', me.id);
  if (error) throw failed('meetings.leave', error);
  await tell(baseUrl, m, me, [m.createdBy], 'left');
}

export function meetingsHandler(request: Request): Promise<Response> {
  return handle(async () => {
    const me = await person(request);
    if (request.method === 'GET') {
      const [people, clients] = await Promise.all([traders(), clientNames(me.email)]);
      return json({ people: people.filter((p) => p.id !== me.id), clients, backDays: MEETING_BACK_DAYS });
    }
    const body = (await readJson<Record<string, unknown>>(request)) ?? {};
    if (request.method === 'DELETE') {
      const m = await meetingById(body.id);
      if (!meetingRights(m, me).remove) throw new HttpError(m.createdBy === me.id ? 409 : 403, m.createdBy === me.id ? 'This meeting is marked as “It took place”. Take the mark off to delete it.' : 'Only the person who added the meeting or an administrator can delete it.');
      const { error } = await db().from('client_meetings').delete().eq('id', m.id);
      if (error) throw failed('meetings.delete', error);
      await tell(appUrl(request), m, me, m.traders.map((t) => t.id), 'cancelled');
      return json({ ok: true });
    }
    if (request.method === 'PATCH') {
      if (!body.id) throw new HttpError(400, 'The meeting is invalid.');
      return json({ meeting: await save(me, body, appUrl(request)) });
    }
    if (body.action === 'check') return json(await check(me, body));
    if (body.action === 'held') return json({ meeting: await hold(me, body) });
    if (body.action === 'leave') {
      await leaveMeeting(me, body, appUrl(request));
      return json({ ok: true });
    }
    return json({ meeting: await save(me, { ...body, id: undefined }, appUrl(request)) }, 201);
  });
}
