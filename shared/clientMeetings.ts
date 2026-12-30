// Meetings with clients (Paweł 30.12.2026): the traders of Trade add them in the Intranet's calendar, with the place and
// who comes from the client's side, and tick "It took place" on the widget "My results". Meetings that took place count
// towards the monthly threshold of the trader's position (shared/salesPay.ts, meetingsMet). Two traders at one meeting
// share one entry: it counts for each of them, and nobody can add the same meeting again or be in two at once (the
// database refuses it, db/schema.sql "client_meetings"). Pure rules; the server is api/_lib/clientMeetings.ts.

import { TRADE, isDay, shiftDay, dayOf, warsawTime, type CalendarPerson, type Viewer } from './dashboard.js';

export const MEETING_MODES = ['in_person', 'video'] as const;
export type MeetingMode = (typeof MEETING_MODES)[number];
export const MEETING_MODE_LABELS: Record<MeetingMode, string> = { in_person: 'In person', video: 'Video call' };

/** A meeting may be added up to this many days after it took place. */
export const MEETING_BACK_DAYS = 7;
export const MEETING_AHEAD_DAYS = 366;
export const MEETING_MAX_HOURS = 24;
export const MEETING_TRADERS_MAX = 5;
export const MEETING_LIMITS = { client: 200, clientPeople: 500, place: 200, note: 2000 };

export interface ClientMeeting {
  id: string;
  client: string;
  /** Who comes from the client's side, as typed. */
  clientPeople: string;
  mode: MeetingMode;
  /** The address, or the link (app) of a video call. */
  place: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  /** Our traders at the meeting; the first is who added it. */
  traders: CalendarPerson[];
  createdBy: string;
  /** When someone ticked "It took place". */
  heldAt: string | null;
  /** Added only after it had ended. */
  addedLater: boolean;
}

/** The form of "Add client meeting". */
export interface ClientMeetingForm {
  client: string;
  clientPeople: string;
  mode: MeetingMode;
  place: string;
  date: string;
  startTime: string;
  endTime: string;
  note: string;
  /** Other traders (ids), without the person who adds it. */
  traders: string[];
}

export interface CleanClientMeeting {
  client: string;
  clientKey: string;
  clientPeople: string;
  mode: MeetingMode;
  place: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  traders: string[];
}

export class ClientMeetingError extends Error {}

/** Who adds meetings with clients: Trade; administrators too (to look after the entries). */
export const addsClientMeetings = (viewer: Pick<Viewer, 'role' | 'department'>) => viewer.role === 'admin' || isTrade(viewer.department);
export const isTrade = (department: string | null | undefined) => department?.trim().toLowerCase() === TRADE.toLowerCase();

/** Legal forms and joining words that do not tell two companies apart. */
const COMPANY_WORDS = new Set([
  'sp', 'z', 'o', 'oo', 'zoo', 'spzoo', 'k', 'sk', 'j', 's', 'a', 'sa', 'c', 'sc', 'spolka', 'akcyjna', 'komandytowa', 'jawna', 'ograniczona', 'odpowiedzialnoscia',
  'gmbh', 'co', 'kg', 'ag', 'ltd', 'limited', 'llc', 'inc', 'plc', 'bv', 'b', 'v', 'nv', 'srl', 'spa', 'sas', 'sarl', 'sl', 'oy', 'ab', 'aps', 'as', 'kft', 'sro', 'r', 'doo', 'd', 'uab', 'sia', 'ou', 'eood', 'ood',
  'the', 'and', 'i', 'und', 'group', 'company',
]);

/**
 * The client's name without what people write differently: capitals, accents, punctuation, "Sp. z o.o.", "GmbH". Two
 * meetings with the same key at the same time are one meeting added twice (the database refuses the second).
 */
export function clientKey(name: string): string {
  const words = name
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[.'’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const own = words.filter((w) => !COMPANY_WORDS.has(w));
  return ((own.length ? own : words).join(' ') || name.trim().toLowerCase()).slice(0, 200);
}

/** The same company, also when one trader typed only the beginning of its name ("Acme" and "Acme Foods GmbH"). */
export function sameClient(a: string, b: string): boolean {
  const x = clientKey(a);
  const y = clientKey(b);
  if (x === y || x.replace(/ /g, '') === y.replace(/ /g, '')) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 3 && long.startsWith(`${short} `);
}

const isTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (value: unknown, max: number, missing: string, name: string): string => {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) throw new ClientMeetingError(missing);
  if (clean.length > max) throw new ClientMeetingError(`${name} can have up to ${max} characters.`);
  return clean;
};

/** Checks the form; throws ClientMeetingError with a message for the person. `me` = who adds the meeting. */
export function cleanClientMeeting(input: unknown, me: string, now = new Date()): CleanClientMeeting {
  const body = (input ?? {}) as Record<string, unknown>;
  const client = text(body.client, MEETING_LIMITS.client, 'Give the name of the client.', 'The client').replace(/\s+/g, ' ');
  const clientPeople = text(body.clientPeople, MEETING_LIMITS.clientPeople, 'Write who takes part on the client’s side.', 'The client’s participants');
  if (!MEETING_MODES.includes(body.mode as MeetingMode)) throw new ClientMeetingError('Choose: in person or a video call.');
  const mode = body.mode as MeetingMode;
  const place = text(body.place, MEETING_LIMITS.place, mode === 'video' ? 'Give the link or the app of the video call.' : 'Give the place of the meeting.', 'The place');
  if (!isDay(body.date)) throw new ClientMeetingError('Choose the day of the meeting.');
  if (!isTime(body.startTime) || !isTime(body.endTime)) throw new ClientMeetingError('Give the start and end time.');
  const startsAt = warsawTime(body.date, body.startTime);
  const endsAt = warsawTime(body.date, body.endTime);
  if (endsAt <= startsAt) throw new ClientMeetingError('The meeting has to end after it starts.');
  const today = dayOf(now);
  if (body.date < shiftDay(today, -MEETING_BACK_DAYS)) throw new ClientMeetingError(`A meeting can be added up to ${MEETING_BACK_DAYS} days after it took place.`);
  if (body.date > shiftDay(today, MEETING_AHEAD_DAYS)) throw new ClientMeetingError('Choose a day within the next year.');
  const noteText = typeof body.note === 'string' ? body.note.trim() : '';
  if (noteText.length > MEETING_LIMITS.note) throw new ClientMeetingError(`The note can have up to ${MEETING_LIMITS.note} characters.`);
  const traders = body.traders ?? [];
  if (!Array.isArray(traders) || traders.some((id) => typeof id !== 'string' || !UUID.test(id))) throw new ClientMeetingError('The traders are invalid.');
  const others = [...new Set(traders.map((id: string) => id.toLowerCase()))].filter((id) => id !== me.toLowerCase());
  if (others.length >= MEETING_TRADERS_MAX) throw new ClientMeetingError(`Up to ${MEETING_TRADERS_MAX} traders can be at one meeting.`);
  return { client, clientKey: clientKey(client), clientPeople, mode, place, startsAt, endsAt, note: noteText || null, traders: others };
}

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Warsaw' });

/** The form of a saved meeting, for "Edit". */
export const meetingForm = (m: ClientMeeting): ClientMeetingForm => ({
  client: m.client,
  clientPeople: m.clientPeople,
  mode: m.mode,
  place: m.place,
  date: dayOf(new Date(m.startsAt)),
  startTime: TIME.format(new Date(m.startsAt)),
  endTime: TIME.format(new Date(m.endsAt)),
  note: m.note ?? '',
  traders: m.traders.filter((t) => t.id !== m.createdBy).map((t) => t.id),
});

/** What the person may do with a meeting now; the server checks the same. */
export function meetingRights(m: Pick<ClientMeeting, 'createdBy' | 'traders' | 'heldAt' | 'startsAt'>, me: { id: string; role: string }, now = new Date()) {
  const author = m.createdBy === me.id;
  const takesPart = m.traders.some((t) => t.id === me.id);
  const open = !m.heldAt;
  return {
    /** "It took place", and taking it back. Only once the meeting has started. */
    hold: takesPart && new Date(m.startsAt).getTime() <= now.getTime(),
    /** Once it took place nothing changes until the tick is taken back. */
    edit: author && open,
    remove: me.role === 'admin' || (author && open),
    /** A trader someone else added takes themselves off. */
    leave: takesPart && !author && open,
  };
}

/** Meetings are kept from the end of December 2026, so January 2027 is the first month that can miss the threshold. */
const MEETINGS_FIRST_MONTH = '2027-01';

/** What to say about a month ("2026-12") and its threshold: "missed" only once the month has ended. */
export const monthGoal = (met: boolean | null, month: string, today: string): boolean | null =>
  met === false && (month < MEETINGS_FIRST_MONTH || month >= today.slice(0, 7)) ? null : met;

/** The meetings of a month that took place, by kind (meetingsMet needs both). */
export function heldInMonth(meetings: Pick<ClientMeeting, 'heldAt' | 'mode' | 'startsAt'>[], month: string): { inPerson: number; video: number } {
  const held = meetings.filter((m) => m.heldAt && dayOf(new Date(m.startsAt)).startsWith(month));
  return { inPerson: held.filter((m) => m.mode === 'in_person').length, video: held.filter((m) => m.mode === 'video').length };
}

/**
 * The widget's list: first the meetings that have ended and wait for the tick (the oldest first), then the coming ones,
 * then the ones that took place (the newest first).
 */
export function sortMeetings<T extends Pick<ClientMeeting, 'heldAt' | 'startsAt'>>(meetings: T[], now = new Date()): T[] {
  const group = (m: T) => (m.heldAt ? 2 : new Date(m.startsAt).getTime() <= now.getTime() ? 0 : 1);
  return [...meetings].sort((a, b) => group(a) - group(b) || (group(a) === 2 ? b.startsAt.localeCompare(a.startsAt) : a.startsAt.localeCompare(b.startsAt)));
}
