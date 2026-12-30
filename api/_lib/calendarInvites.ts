// Invitations to events of the company calendar (owner's request of 9.12.2026: "zapraszanie użytkowników do
// wydarzeń"). Google guests are not possible: the calendar is a plain Gmail calendar and its service account may not
// invite anyone without Google Workspace (domain-wide delegation; Google answers 403 forbiddenForServiceAccounts). So
// the Intranet keeps who is invited (public.calendar_invites, migration hub_calendar_invites), tells them (the bell and
// an e-mail with "Dodaj do mojego kalendarza", a filled-in Google Calendar link) and shows them the event even when
// it is not "Visible to everyone". They answer Going / Not going in the event's details (owner's decision of 9.12.2026);
// a "Not going" reaches who invited them (the bell). Invitations belong to the series of a repeating event.
//
// Only the hub's server reads and writes the table (RLS without policies).

import { canSeeWidget, googleCalendarLink, type CalendarGuest, type CalendarPerson, type CleanCalendarEvent, type GuestResponse } from '../../shared/dashboard.js';
import { isAvailable } from '../../shared/access.js';
import { logError } from './monitoring.js';
import { notify, resolveTodos, type Recipient } from './notifications.js';
import { db } from './supabase.js';

const TABLE = 'calendar_invites';

const nameOf = (row: { full_name?: unknown; email?: unknown }) => (row.full_name as string | null)?.trim() || String(row.email ?? 'Former user');

/** Active people who see the company calendar (the widget and the Calendar module), by name. */
export async function invitablePeople(): Promise<CalendarPerson[]> {
  const { data, error } = await db().from('profiles').select('id, email, full_name, role, apps').is('deactivated_at', null);
  if (error) throw error;
  const leave = isAvailable('leave', process.env.VITE_HUB_MODULES);
  return (data ?? [])
    .filter((p) => canSeeWidget({ role: p.role as 'admin' | 'user', apps: (p.apps as string[] | null) ?? [], department: null }, 'calendar', leave))
    .map((p) => ({ id: String(p.id), name: nameOf(p) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

/** The people of these ids (any state), as recipients of notices. */
export async function recipients(ids: string[]): Promise<Recipient[]> {
  if (!ids.length) return [];
  const { data, error } = await db().from('profiles').select('id, email, full_name, deactivated_at').in('id', ids);
  if (error) throw error;
  return (data ?? []).filter((p) => !p.deactivated_at).map((p) => ({ id: String(p.id), email: String(p.email ?? ''), name: nameOf(p) }));
}

/** The guests of these events (series ids), with names; events without guests are not in the map. */
export async function guestsOf(eventIds: string[]): Promise<Map<string, CalendarGuest[]>> {
  const result = new Map<string, CalendarGuest[]>();
  const ids = [...new Set(eventIds)];
  if (!ids.length) return result;
  const { data, error } = await db().from(TABLE).select('event_id, user_id, response').in('event_id', ids);
  if (error) throw error;
  const rows = data ?? [];
  if (!rows.length) return result;
  const { data: people, error: peopleError } = await db().from('profiles').select('id, email, full_name').in('id', [...new Set(rows.map((r) => String(r.user_id)))]);
  if (peopleError) throw peopleError;
  const names = new Map((people ?? []).map((p) => [String(p.id), nameOf(p)]));
  for (const r of rows) {
    const list = result.get(String(r.event_id)) ?? [];
    list.push({ id: String(r.user_id), name: names.get(String(r.user_id)) ?? 'Former user', response: r.response as GuestResponse });
    result.set(String(r.event_id), list);
  }
  for (const list of result.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  return result;
}

/** The names of the people to invite, in the order of the list (for the event's description in Google). */
export async function guestNames(ids: string[]): Promise<string[]> {
  const people = await recipients(ids);
  const names = new Map(people.map((p) => [p.id, p.name]));
  return ids.flatMap((id) => (names.has(id) ? [names.get(id)!] : []));
}

/** Checks that everyone may be invited (active and sees the calendar); returns the ids, or throws with a message. */
export async function checkGuests(ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const allowed = new Set((await invitablePeople()).map((p) => p.id));
  const wrong = ids.filter((id) => !allowed.has(id));
  if (wrong.length) throw new Error('Some of the invited people cannot see the company calendar or no longer have an account.');
  return ids;
}

/** Sets who is invited to an event; returns the people invited now for the first time. Answers of the others stay. */
export async function setGuests(eventId: string, ids: string[], invitedBy: string): Promise<string[]> {
  return (await changeGuests(eventId, ids, invitedBy)).added;
}

/** Sets who is invited; returns who was added and who was taken off the list (9.12.2026: they are told). */
export async function changeGuests(eventId: string, ids: string[], invitedBy: string): Promise<{ added: string[]; gone: string[] }> {
  const { data, error } = await db().from(TABLE).select('user_id').eq('event_id', eventId);
  if (error) throw error;
  const before = new Set((data ?? []).map((r) => String(r.user_id)));
  const gone = [...before].filter((id) => !ids.includes(id));
  const added = ids.filter((id) => !before.has(id));
  if (gone.length) {
    const { error: deleteError } = await db().from(TABLE).delete().eq('event_id', eventId).in('user_id', gone);
    if (deleteError) throw deleteError;
  }
  if (added.length) {
    const { error: insertError } = await db().from(TABLE).insert(added.map((user_id) => ({ event_id: eventId, user_id, invited_by: invitedBy })));
    if (insertError) throw insertError;
  }
  return { added, gone };
}

/** The ids of the people invited to an event. */
export async function guestIds(eventId: string): Promise<string[]> {
  const { data, error } = await db().from(TABLE).select('user_id').eq('event_id', eventId);
  if (error) throw error;
  return (data ?? []).map((r) => String(r.user_id));
}

/** Saves an invited person's answer; null when they are not invited (any more). Returns who invited them. */
export async function respond(eventId: string, userId: string, response: Exclude<GuestResponse, 'pending'>): Promise<{ invitedBy: string | null } | null> {
  const { data, error } = await db()
    .from(TABLE)
    .update({ response, responded_at: new Date().toISOString() })
    .eq('event_id', eventId)
    .eq('user_id', userId)
    .select('invited_by');
  if (error) throw error;
  if (!data?.length) return null;
  return { invitedBy: (data[0].invited_by as string | null) ?? null };
}

/** Removes the invitations of a deleted event; returns who was invited. */
export async function dropGuests(eventId: string): Promise<string[]> {
  const { data, error } = await db().from(TABLE).delete().eq('event_id', eventId).select('user_id');
  if (error) throw error;
  return (data ?? []).map((r) => String(r.user_id));
}

const WHEN_DAY = new Intl.DateTimeFormat('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Warsaw' });
const WHEN_DATE = new Intl.DateTimeFormat('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const WHEN_TIME = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });

/** "środa, 10 grudnia 2026, 09:00–10:00" or "… (cały dzień)", in Polish for the e-mail. */
export function whenInPolish(event: Pick<CleanCalendarEvent, 'allDay' | 'start' | 'end'>): string {
  if (event.allDay) {
    const last = new Date(`${event.end}T00:00:00Z`);
    last.setUTCDate(last.getUTCDate() - 1);
    const first = WHEN_DATE.format(new Date(`${event.start}T00:00:00Z`));
    const lastDay = WHEN_DATE.format(last);
    return first === lastDay ? `${first} (cały dzień)` : `${first} – ${lastDay} (cały dzień)`;
  }
  const start = new Date(event.start);
  const end = new Date(event.end);
  const day = WHEN_DAY.format(start);
  const endDay = WHEN_DAY.format(end);
  return day === endDay ? `${day}, ${WHEN_TIME.format(start)}–${WHEN_TIME.format(end)}` : `${day}, ${WHEN_TIME.format(start)} – ${endDay}, ${WHEN_TIME.format(end)}`;
}

/** The first day of an event (YYYY-MM-DD, Polish time), for the link to the Calendar module. */
const firstDay = (event: Pick<CleanCalendarEvent, 'allDay' | 'start'>) =>
  event.allDay ? event.start : new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date(event.start));

/** The event in the Calendar module: its month, with its details open. */
export const eventLink = (eventId: string, event: Pick<CleanCalendarEvent, 'allDay' | 'start'>) =>
  `/calendar?event=${encodeURIComponent(eventId)}&day=${firstDay(event)}`;

/** Tells the newly invited people: the bell and an e-mail (Polish) with a link to add the event to their own calendar. */
export async function notifyInvited(baseUrl: string, eventId: string, event: CleanCalendarEvent, ids: string[], inviter: { id: string; name: string }): Promise<void> {
  if (!ids.length) return;
  try {
    const to = await recipients(ids);
    const when = whenInPolish(event);
    await notify(baseUrl, {
      module: 'calendar',
      kind: 'calendar.invited',
      to,
      actorId: inviter.id,
      subject: eventSubject(eventId),
      title: `${inviter.name} invited you: ${event.title}`,
      body: event.location ? `${event.title} · ${event.location}` : event.title,
      link: eventLink(eventId, event),
      email: {
        module: 'Kalendarz',
        title: `Zaproszenie: ${event.title}`,
        lead: `${inviter.name} zaprasza Cię na wydarzenie „${event.title}”.`,
        todo: 'Potwierdź w Intranecie, czy będziesz (Going / Not going).',
        details: [['Kiedy', when], ...(event.location ? [['Gdzie', event.location] as [string, string]] : []), ['Zaprasza', inviter.name]],
        comment: event.description,
        button: 'Odpowiedz w Intranecie',
        links: [{ label: 'Dodaj do mojego kalendarza Google', url: googleCalendarLink(event) }],
        footer: 'Dostajesz tę wiadomość, bo ktoś zaprosił Cię na wydarzenie w kalendarzu firmy w Intranecie Nutri Partners.',
      },
    });
  } catch (error) {
    logError('calendar.invite', error);
  }
}

/** "Not going": the bell to the person who invited them. */
export async function notifyDeclined(baseUrl: string, eventId: string, event: { title: string; allDay: boolean; start: string }, invitedBy: string | null, guest: { id: string; name: string }): Promise<void> {
  if (!invitedBy) return;
  try {
    await notify(baseUrl, {
      module: 'calendar',
      kind: 'calendar.declined',
      to: await recipients([invitedBy]),
      actorId: guest.id,
      title: `${guest.name} is not going: ${event.title}`,
      link: eventLink(eventId, event),
    });
  } catch (error) {
    logError('calendar.declined', error);
  }
}

/** The subject of an event's notifications (the series id, with or without the `event-` prefix). */
export const eventSubject = (eventId: string) => `event:${eventId.replace(/^event-/, '')}`;

/** A guest answered: their own invitation is no longer a to-do (9.12.2026). */
export async function answered(eventId: string, guest: { id: string; name: string }): Promise<void> {
  await resolveTodos(eventSubject(eventId), { name: guest.name }, [guest.id]);
}

/** What changed for the guests: the time (also the repeating) and the place. Pure, tested in calendarInvites.test.ts. */
export function eventChanges(
  before: Pick<CleanCalendarEvent, 'allDay' | 'start' | 'end' | 'location' | 'recurrence'>,
  after: Pick<CleanCalendarEvent, 'allDay' | 'start' | 'end' | 'location' | 'recurrence'>,
): ('when' | 'where')[] {
  const at = (allDay: boolean, value: string) => (allDay ? value.slice(0, 10) : String(new Date(value).getTime()));
  const when = before.allDay !== after.allDay
    || at(before.allDay, before.start) !== at(after.allDay, after.start)
    || at(before.allDay, before.end) !== at(after.allDay, after.end)
    || (before.recurrence ?? []).join('|') !== (after.recurrence ?? []).join('|');
  const where = (before.location ?? '').trim() !== (after.location ?? '').trim();
  return [...(when ? (['when'] as const) : []), ...(where ? (['where'] as const) : [])];
}

/** C1 (9.12.2026): the time or place of an event changed: the guests who were already invited get the bell and an e-mail. */
export async function notifyChanged(baseUrl: string, eventId: string, event: CleanCalendarEvent, ids: string[], actor: { id: string; name: string }, changes: ('when' | 'where')[]): Promise<void> {
  if (!ids.length || !changes.length) return;
  try {
    const what = changes.length === 2 ? 'time and place' : changes[0] === 'when' ? 'time' : 'place';
    const when = whenInPolish(event);
    await notify(baseUrl, {
      module: 'calendar',
      kind: 'calendar.changed',
      to: await recipients(ids),
      actorId: actor.id,
      title: `New ${what}: ${event.title}`,
      body: [changes.includes('when') ? when : null, event.location].filter(Boolean).join(' · ') || null,
      link: eventLink(eventId, event),
      subject: eventSubject(eventId),
      email: {
        module: 'Kalendarz',
        title: `Zmiana ${changes.length === 2 ? 'terminu i miejsca' : changes[0] === 'when' ? 'terminu' : 'miejsca'}: ${event.title}`,
        lead: `${actor.name} zmienił(a) wydarzenie „${event.title}”, na które jesteś zaproszony(-a).`,
        details: [['Kiedy', when], ...(event.location ? [['Gdzie', event.location] as [string, string]] : [])],
        button: 'Otwórz w Intranecie',
        links: [{ label: 'Dodaj nowy termin do mojego kalendarza Google', url: googleCalendarLink(event) }],
        footer: 'Dostajesz tę wiadomość, bo jesteś zaproszony(-a) na to wydarzenie w kalendarzu firmy w Intranecie Nutri Partners.',
      },
    });
  } catch (error) {
    logError('calendar.changed', error);
  }
}

/** C2 (9.12.2026): people taken off the guest list: the bell, and their invitation is no longer a to-do. */
export async function notifyUninvited(baseUrl: string, eventId: string, event: { title: string }, ids: string[], actor: { id: string; name: string }): Promise<void> {
  if (!ids.length) return;
  try {
    await resolveTodos(eventSubject(eventId), { name: actor.name }, ids);
    await notify(baseUrl, { module: 'calendar', kind: 'calendar.uninvited', to: await recipients(ids), actorId: actor.id, title: `You are no longer invited: ${event.title}`, body: `By ${actor.name}.`, link: '/calendar', subject: eventSubject(eventId) });
  } catch (error) {
    logError('calendar.uninvited', error);
  }
}

/** C3 (9.12.2026): an administrator changed or deleted an event someone else added: its author gets the bell. */
export async function notifyAuthor(baseUrl: string, eventId: string, event: Pick<CleanCalendarEvent, 'title' | 'allDay' | 'start'>, authorId: string | null, actor: { id: string; name: string }, deleted: boolean): Promise<void> {
  if (!authorId || authorId === actor.id) return;
  try {
    await notify(baseUrl, {
      module: 'calendar',
      kind: deleted ? 'calendar.deleted_by_other' : 'calendar.edited_by_other',
      to: await recipients([authorId]),
      actorId: actor.id,
      title: `${actor.name} ${deleted ? 'deleted' : 'changed'} your event: ${event.title}`,
      link: deleted ? '/calendar' : eventLink(eventId, event),
      subject: eventSubject(eventId),
    });
  } catch (error) {
    logError('calendar.author', error);
  }
}

/** A deleted event: the bell to those who were invited. */
export async function notifyCancelled(baseUrl: string, event: { title: string }, ids: string[], actorId: string, eventId?: string, actorName?: string): Promise<void> {
  if (eventId) await resolveTodos(eventSubject(eventId), actorName ? { name: actorName } : null);
  if (!ids.length) return;
  try {
    await notify(baseUrl, { module: 'calendar', kind: 'calendar.cancelled', to: await recipients(ids), actorId, title: `Cancelled: ${event.title}`, link: '/calendar', ...(eventId ? { subject: eventSubject(eventId) } : {}) });
  } catch (error) {
    logError('calendar.cancelled', error);
  }
}
