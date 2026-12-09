import { describe, expect, it } from 'vitest';
import { CalendarEventError, GUESTS_MAX, cleanGuests, eventDescription, eventForm, googleCalendarLink, HUB_FOOTER } from '../../shared/dashboard';
import { newEventBody } from './googleCalendar';
import { eventChanges, eventLink, eventSubject, whenInPolish } from './calendarInvites';

// Invitations to events of the company calendar (9.12.2026).

const A = 'a1b2c3d4-0000-4000-8000-000000000001';
const B = 'a1b2c3d4-0000-4000-8000-000000000002';

describe('cleanGuests', () => {
  it('keeps the ids once, and missing means "no change"', () => {
    expect(cleanGuests(undefined)).toBeUndefined();
    expect(cleanGuests([])).toEqual([]);
    expect(cleanGuests([A, B, A.toUpperCase()])).toEqual([A, B]);
  });
  it('refuses what is not a list of ids, and too many people', () => {
    expect(() => cleanGuests('x')).toThrow(CalendarEventError);
    expect(() => cleanGuests(['tom'])).toThrow('The invited people are invalid.');
    const many = Array.from({ length: GUESTS_MAX + 1 }, (_, i) => `a1b2c3d4-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(() => cleanGuests(many)).toThrow(`You can invite up to ${GUESTS_MAX} people.`);
  });
});

describe('googleCalendarLink', () => {
  it('fills in Google\'s form for a new event in one\'s own calendar', () => {
    const timed = new URL(googleCalendarLink({ title: 'Workshop', allDay: false, start: '2026-12-10T08:00:00.000Z', end: '2026-12-10T09:30:00.000Z', location: 'Rzeszów', description: 'Bring a laptop.' }));
    expect(timed.origin + timed.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(timed.searchParams.get('action')).toBe('TEMPLATE');
    expect(timed.searchParams.get('text')).toBe('Workshop');
    expect(timed.searchParams.get('dates')).toBe('20261210T080000Z/20261210T093000Z');
    expect(timed.searchParams.get('location')).toBe('Rzeszów');
    expect(timed.searchParams.get('details')).toBe('Bring a laptop.');
    const allDay = new URL(googleCalendarLink({ title: 'Fair', allDay: true, start: '2026-12-01', end: '2026-12-04', recurrence: ['RRULE:FREQ=YEARLY'] }));
    expect(allDay.searchParams.get('dates')).toBe('20261201/20261204');
    expect(allDay.searchParams.get('recur')).toBe('RRULE:FREQ=YEARLY');
    expect(allDay.searchParams.has('location')).toBe(false);
  });
});

describe('the invited people in Google', () => {
  const event = { title: 'Workshop', allDay: true, start: '2026-12-10', end: '2026-12-11', location: null, description: 'Bring a laptop.', everyone: false, label: null };
  it('are named on a line after "Dodane w Intranecie …", which the details and the form leave out', () => {
    const body = newEventBody(event, { id: 'u1', name: 'Anna Nowak' }, 'https://hub.example', null, ['Tom Trader', 'Tia Trade']);
    expect(body.description).toBe(`Bring a laptop.\n\n${HUB_FOOTER}Anna Nowak: https://hub.example\nZaproszeni: Tom Trader, Tia Trade`);
    expect(eventDescription(body.description)).toEqual({ text: 'Bring a laptop.', addedBy: 'Anna Nowak' });
    expect(eventForm({ ...event, description: body.description, start: '2026-12-10', end: '2026-12-11', guests: [A] })).toMatchObject({ description: 'Bring a laptop.', guests: [A] });
    expect(newEventBody(event, { id: 'u1', name: 'Anna Nowak' }, 'https://hub.example').description).not.toContain('Zaproszeni');
  });
});

describe('the invitation e-mail', () => {
  it('says when in Polish, in Polish time', () => {
    expect(whenInPolish({ allDay: false, start: '2026-12-10T08:00:00.000Z', end: '2026-12-10T09:30:00.000Z' })).toBe('czwartek, 10 grudnia 2026, 09:00–10:30');
    expect(whenInPolish({ allDay: true, start: '2026-12-10', end: '2026-12-11' })).toBe('czwartek, 10 grudnia 2026 (cały dzień)');
    expect(whenInPolish({ allDay: true, start: '2026-12-10', end: '2026-12-12' })).toBe('czwartek, 10 grudnia 2026 – piątek, 11 grudnia 2026 (cały dzień)');
  });
  it('links to the event in the Calendar module, on its day in Poland', () => {
    expect(eventLink('event-abc', { allDay: false, start: '2026-12-10T23:30:00.000Z' })).toBe('/calendar?event=event-abc&day=2026-12-11');
    expect(eventLink('event-abc', { allDay: true, start: '2026-12-10' })).toBe('/calendar?event=event-abc&day=2026-12-10');
  });
});

const timed = { allDay: false, start: '2026-12-11T09:00:00.000Z', end: '2026-12-11T10:00:00.000Z', location: 'Rzeszów office', recurrence: undefined };

describe('eventChanges', () => {
  it('sees the same time written by Google differently as no change', () => {
    expect(eventChanges({ ...timed, start: '2026-12-11T10:00:00+01:00', end: '2026-12-11T11:00:00+01:00' }, timed)).toEqual([]);
  });

  it('finds a new time, a new place or both', () => {
    expect(eventChanges(timed, { ...timed, start: '2026-12-11T10:00:00.000Z', end: '2026-12-11T11:00:00.000Z' })).toEqual(['when']);
    expect(eventChanges(timed, { ...timed, location: 'Lublin office' })).toEqual(['where']);
    expect(eventChanges(timed, { ...timed, allDay: true, start: '2026-12-11', end: '2026-12-12', location: null })).toEqual(['when', 'where']);
    expect(eventChanges(timed, { ...timed, recurrence: ['RRULE:FREQ=WEEKLY'] })).toEqual(['when']);
  });

  it('names the subject by the series id', () => {
    expect(eventSubject('event-abc123')).toBe('event:abc123');
    expect(eventSubject('abc123')).toBe('event:abc123');
  });
});
