import { describe, expect, it } from 'vitest';
import { addsClientMeetings, cleanClientMeeting, clientKey, heldInMonth, meetingForm, meetingRights, sameClient, sortMeetings, type ClientMeeting } from './clientMeetings';

const ME = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const now = new Date('2027-01-11T12:00:00Z');
const form = { client: ' Acme  Foods ', clientPeople: 'Jane Doe', mode: 'in_person', place: 'Vienna', date: '2027-01-12', startTime: '10:00', endTime: '11:30', note: '', traders: [OTHER, OTHER, ME] };
const meeting = (extra: Partial<ClientMeeting> = {}): ClientMeeting => ({ id: 'm', client: 'Acme', clientPeople: 'Jane Doe', mode: 'in_person', place: 'Vienna', startsAt: '2027-01-11T09:00:00.000Z', endsAt: '2027-01-11T10:00:00.000Z', note: null, traders: [{ id: ME, name: 'Me' }, { id: OTHER, name: 'Other' }], createdBy: ME, heldAt: null, addedLater: false, ...extra });

describe('meetings with clients', () => {
  it('are added by Trade and administrators', () => {
    expect(addsClientMeetings({ role: 'user', department: 'Trade' })).toBe(true);
    expect(addsClientMeetings({ role: 'user', department: 'Logistics' })).toBe(false);
    expect(addsClientMeetings({ role: 'admin', department: null })).toBe(true);
  });
  it('need the client, its participants, the place and the day', () => {
    const clean = cleanClientMeeting(form, ME, now);
    expect(clean).toMatchObject({ client: 'Acme Foods', clientKey: 'acme foods', startsAt: '2027-01-12T09:00:00.000Z', endsAt: '2027-01-12T10:30:00.000Z', traders: [OTHER], note: null });
    for (const [field, message] of [['client', /client/], ['clientPeople', /client’s side/], ['place', /place/], ['date', /day/]] as const)
      expect(() => cleanClientMeeting({ ...form, [field]: ' ' }, ME, now)).toThrow(message);
  });
  it('cannot end before they start or be added long afterwards', () => {
    expect(() => cleanClientMeeting({ ...form, endTime: '09:00' }, ME, now)).toThrow(/end after/);
    expect(cleanClientMeeting({ ...form, date: '2027-01-04' }, ME, now).startsAt).toContain('2027-01-04');
    expect(() => cleanClientMeeting({ ...form, date: '2027-01-03' }, ME, now)).toThrow(/7 days/);
  });
  it('recognise the same client written differently', () => {
    expect(clientKey('Żółw Sp. z o.o.')).toBe('zolw');
    expect(sameClient('ACME Foods GmbH', 'acme foods')).toBe(true);
    expect(sameClient('Acme', 'Acme Foods')).toBe(true);
    expect(sameClient('Acme', 'Acmeron')).toBe(false);
    expect(sameClient('Acme Foods', 'Acme Pharma')).toBe(false);
  });
  it('are marked only once they started, by anyone who takes part, and then do not change', () => {
    expect(meetingRights(meeting(), { id: OTHER, role: 'user' }, now)).toEqual({ hold: true, edit: false, remove: false, leave: true });
    expect(meetingRights(meeting({ startsAt: '2027-01-12T09:00:00Z' }), { id: ME, role: 'user' }, now)).toEqual({ hold: false, edit: true, remove: true, leave: false });
    expect(meetingRights(meeting({ heldAt: '2027-01-11T11:00:00Z' }), { id: ME, role: 'user' }, now)).toEqual({ hold: true, edit: false, remove: false, leave: false });
    expect(meetingRights(meeting(), { id: 'x', role: 'admin' }, now)).toMatchObject({ hold: false, remove: true });
  });
  it('count in their month only when held; waiting ones come first', () => {
    const list = [meeting({ id: 'held', heldAt: 'x' }), meeting({ id: 'coming', startsAt: '2027-01-12T09:00:00Z' }), meeting({ id: 'waits' }), meeting({ id: 'video', mode: 'video', heldAt: 'x', startsAt: '2027-01-05T09:00:00Z' })];
    expect(heldInMonth(list, '2027-01')).toEqual({ inPerson: 1, video: 1 });
    expect(heldInMonth(list, '2026-12')).toEqual({ inPerson: 0, video: 0 });
    expect(sortMeetings(list, now).map((m) => m.id)).toEqual(['waits', 'coming', 'held', 'video']);
  });
  it('give their form back for editing', () => {
    expect(meetingForm(meeting())).toMatchObject({ date: '2027-01-11', startTime: '10:00', endTime: '11:00', traders: [OTHER] });
  });
});
