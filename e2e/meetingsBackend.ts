// Meetings with clients and "My results" of the in-memory backend (e2e/backend.ts). The rules are the server's own
// (shared/clientMeetings.ts); the names and numbers are made up, because the repo is public.
import type { Request } from '@playwright/test';
import { overlaps, type ConflictCheck } from '../shared/calendarConflicts.ts';
import { cleanClientMeeting, heldInMonth, meetingRights, sameClient, sortMeetings, type ClientMeeting } from '../shared/clientMeetings.ts';
import { dayOf, dayStart, monthOf, shiftDay, type CalendarItem, type CalendarPerson } from '../shared/dashboard.ts';
import { quarterOf, quarterParam, type MyResults } from '../shared/myResults.ts';
import { TRADER_DATA } from './sales.fixture.ts';

interface Viewer {
  id: string;
  name: string;
  role: 'admin' | 'user';
  full: boolean;
}

export interface MeetingsFake {
  meetings: ClientMeeting[];
  traders: CalendarPerson[];
}

type Answer = { body: unknown; status?: number };

const at = (fake: MeetingsFake, start: string, end: string, except?: unknown) => fake.meetings.filter((m) => m.id !== except && overlaps(start, end, m.startsAt, m.endsAt));

export function meetingsAnswer(fake: MeetingsFake, request: Request, me: Viewer): Answer {
  if (request.method() === 'GET') return { body: { people: fake.traders.filter((t) => t.id !== me.id), clients: ['Sample Nutrition', 'Example Foods Ltd'], backDays: 7 } };
  const body = request.postDataJSON() as Record<string, unknown>;
  const found = fake.meetings.find((m) => m.id === body.id);
  if (request.method() === 'DELETE') {
    fake.meetings = fake.meetings.filter((m) => m !== found);
    return { body: { ok: true } };
  }
  if (body.action === 'held') {
    if (!found || !meetingRights(found, me).hold) return { body: { error: 'This meeting has not started yet.' }, status: 409 };
    found.heldAt = body.held ? new Date().toISOString() : null;
    return { body: { meeting: found } };
  }
  if (body.action === 'leave') {
    found!.traders = found!.traders.filter((t) => t.id !== me.id);
    return { body: { ok: true } };
  }
  try {
    const clean = cleanClientMeeting(body, me.id);
    const people = [me.id, ...clean.traders];
    const now = at(fake, clean.startsAt, clean.endsAt, body.id);
    const same = now.find((m) => sameClient(m.client, clean.client));
    const busy = now.flatMap((m) => m.traders).find((t) => people.includes(t.id));
    const blocked = same ? `${same.traders.map((t) => t.name).join(' and ')} already has a meeting with this client at this time.` : busy ? `${busy.name} already has a meeting with a client at this time.` : null;
    if (body.action === 'check') return { body: { conflicts: [], calendarChecked: true, blocked } satisfies ConflictCheck };
    if (blocked) return { body: { error: blocked }, status: 409 };
    const names = [{ id: me.id, name: me.name }, ...fake.traders].filter((t, i, all) => people.includes(t.id) && all.findIndex((x) => x.id === t.id) === i);
    const meeting: ClientMeeting = { client: clean.client, clientPeople: clean.clientPeople, mode: clean.mode, place: clean.place, startsAt: clean.startsAt, endsAt: clean.endsAt, note: clean.note, id: found?.id ?? `00000000-0000-4000-9000-${String(fake.meetings.length + 1).padStart(12, '0')}`, traders: names, createdBy: me.id, heldAt: null, addedLater: Date.parse(clean.endsAt) < Date.now() };
    fake.meetings = [...fake.meetings.filter((m) => m !== found), meeting];
    return { body: { meeting }, status: found ? 200 : 201 };
  } catch (error) {
    return { body: { error: (error as Error).message }, status: 400 };
  }
}

/** The clashes of a company event, or of one's own leave: meetings with clients of the people. */
export function eventCheck(fake: MeetingsFake, body: Record<string, unknown>, me: Viewer): ConflictCheck {
  const leave = body.leave as { start: string; end: string } | undefined;
  const [first, last] = leave ? [leave.start, leave.end] : [String(body.date), String(body.endDate)];
  const people = leave ? [me.id] : [me.id, ...((body.guests as string[] | undefined) ?? [])];
  const conflicts = at(fake, dayStart(first), dayStart(shiftDay(last, 1))).flatMap((m) =>
    m.traders.filter((t) => people.includes(t.id)).map((t) => ({ userId: t.id, name: t.name, kind: 'meeting' as const, title: 'Meeting with a client', start: m.startsAt, end: m.endsAt, allDay: false })));
  return { conflicts, calendarChecked: true };
}

export const meetingItemsOf = (fake: MeetingsFake, me: Viewer, from: string, days: number): CalendarItem[] =>
  at(fake, dayStart(from), dayStart(shiftDay(from, days)))
    .filter((m) => me.full || m.traders.some((t) => t.id === me.id))
    .map((m) => ({ id: `meeting-${m.id}`, kind: 'meeting', title: m.client, detail: null, start: m.startsAt, end: m.endsAt, allDay: false, location: m.mode === 'in_person' ? m.place : null, meeting: m }));

/** Quarter's margin 5 000 of a break-even 20 000, three invoices without costs, 12 calls a day. */
export function resultsAnswer(fake: MeetingsFake, url: URL, me: Viewer): MyResults {
  const today = dayOf(new Date());
  const month = monthOf(new Date());
  const quarter = quarterOf(quarterParam(url.searchParams.get('quarter'), today), today);
  const preview = url.searchParams.has('trader');
  const mine = fake.meetings.filter((m) => m.traders.some((t) => t.id === me.id));
  const t = TRADER_DATA;
  return {
    inRanking: true,
    name: preview ? 'Bob Beta' : me.name,
    position: 'Junior ICT',
    quarter,
    result: { margin: { eur: 5_000, prevEur: 2_500, purchaseCountedEur: 400, purchaseWeightPct: 20, transactions: 4, breakEvenEur: 20_000, targetEur: 36_000, syncedAt: '2026-12-05T18:17:00Z' }, inNutriflow: true, missingCosts: 3, missingUnlinked: 2, place: 2, placeOf: 3 },
    goals: { callsPerDay: 11, meetingsInPerson: 1, meetingsVideo: 3, activeCustomersQ: 5, transactionsQ: 10 },
    calls: [{ from: '2026-11-02', to: '2026-12-01', calls: 240, days: 20, perDay: 12 }],
    meetings: { month, ...heldInMonth(mine, month), list: sortMeetings(mine) },
    ...(preview ? { preview: true } : {}),
    ...(url.searchParams.get('view') === 'page'
      ? { details: { monthly: t.monthly, contracts: t.contractsTotal, contractsEur: 30_000, customers: t.customers, alerts: t.alerts, inquiries: { own: t.inquiries!.own, team: t.inquiries!.team, waiting: t.inquiries!.waiting } } }
      : {}),
  };
}
