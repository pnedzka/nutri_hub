import { describe, expect, it } from 'vitest';
import { eventLine, morningDigest, type DigestPerson } from './dayNotices';

const person = (id: string, extra: Partial<DigestPerson> = {}): DigestPerson => ({
  id, email: `${id}@example.com`, name: id, role: 'user', apps: ['leave'], department: 'Trade', ...extra,
});
const day = '2026-11-25';
const away = [
  { userId: 'anna', name: 'Anna', halfDay: false },
  { userId: 'ewa', name: 'Ewa', halfDay: true },
];
const events = [
  { id: '1', title: 'Board meeting', start: '2026-11-25T09:30:00+01:00', end: '2026-11-25T10:30:00+01:00', allDay: false, location: null },
  { id: '2', title: 'Training', start: '2026-11-25', end: '2026-11-26', allDay: true, location: null },
];

describe('morningDigest (25.11.2026)', () => {
  it('tells people with Leave who is away, without the company events', () => {
    const notice = morningDigest(person('jan'), away, events, day, true)!;
    expect(notice.title).toBe('Today: 2 people away');
    expect(notice.body).toBe('Away: Anna, Ewa (half day).');
    expect(notice.email).toBeUndefined();
    expect(notice.to.map((r) => r.id)).toEqual(['jan']);
  });

  it('adds every company event for administrators and "Full calendar", the ones for everyone to the others', () => {
    const notice = morningDigest(person('kasia', { department: 'Administration', apps: ['leave', 'calendar-all'] }), away, events, day, true)!;
    expect(notice.title).toBe('Today: 2 people away, 2 events');
    expect(notice.body).toBe('Away: Anna, Ewa (half day). Events: 09:30 Board meeting; All day: Training.');
    expect(morningDigest(person('boss', { role: 'admin', apps: [] }), [], events, day, true)!.title).toBe('Today: 2 events');
    // Board or Administration alone no longer shows the company calendar (decision of 9.12.2026).
    expect(morningDigest(person('marek', { department: 'Board', apps: [] }), [], events, day, true)).toBeNull();
    const party = { id: '3', title: 'Christmas party', start: '2026-11-25T19:00:00+01:00', end: '2026-11-25T22:00:00+01:00', allDay: false, location: null, everyone: true };
    expect(morningDigest(person('jan'), [], [...events, party], day, true)!.body).toBe('Events: 19:00 Christmas party.');
    // Invited in the Intranet (9.12.2026): the event too, also one occurrence of a series.
    expect(morningDigest(person('jan'), [], events, day, true, new Set([events[0].id]))!.body).toBe(`Events: ${eventLine(events[0], day)}.`);
  });

  it('leaves out the person themselves, and says nothing to someone away all day or when nothing happens', () => {
    expect(morningDigest(person('anna'), away, events, day, true)).toBeNull();
    expect(morningDigest(person('ewa'), away, null, day, true)!.body).toBe('Away: Anna.');
    expect(morningDigest(person('jan'), [], events, day, true)).toBeNull();
    expect(morningDigest(person('jan', { apps: [] }), away, null, day, true)).toBeNull();
    expect(morningDigest(person('jan'), away, null, day, false)).toBeNull();
  });

  it('lists remote work apart from who is away, and still tells the person working remotely (9.12.2026)', () => {
    const withRemote = [...away, { userId: 'olek', name: 'Olek', halfDay: false, remote: true }];
    const notice = morningDigest(person('jan'), withRemote, null, day, true)!;
    expect(notice.title).toBe('Today: 2 people away, 1 person remote');
    expect(notice.body).toBe('Away: Anna, Ewa (half day). Remote: Olek.');
    expect(morningDigest(person('olek'), withRemote, null, day, true)!.body).toBe('Away: Anna, Ewa (half day).');
  });

  it('writes an event that started earlier with its end', () => {
    expect(eventLine({ id: '3', title: 'Trip', start: '2026-11-24T08:00:00+01:00', end: '2026-11-25T11:00:00+01:00', allDay: false, location: null }, day)).toBe('Until 11:00: Trip');
  });
});
