import { generateKeyPairSync } from 'node:crypto';
import { cleanEvent, eventForm } from '../../shared/dashboard';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { calendarConfig, eventId, eventTitle, googleEventPatch, listEvents, newEventBody, syncToCalendar, toEvent, writesCalendar } from './googleCalendar';

const leave = { id: '3F2A1C9E-0B1D-4E5F-8A9B-112233445566', type: 'vacation' as const, start: '2026-12-28', end: '2026-12-31', halfDay: false, status: 'approved', personName: 'Anna Kowalska' };

describe('Google Calendar copy of leave', () => {
  it('gives each request an event id Google accepts (a–v, 0–9, 5–1024 characters)', () => {
    const id = eventId(leave.id);
    expect(id).toBe('lv3f2a1c9e0b1d4e5f8a9b112233445566');
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
  });

  it('shows the type only as leave, business trip or absence', () => {
    expect(eventTitle(leave)).toBe('Anna Kowalska: urlop');
    expect(eventTitle({ ...leave, type: 'business_trip' })).toBe('Anna Kowalska: delegacja');
    expect(eventTitle({ ...leave, type: 'sick' })).toBe('Anna Kowalska: nieobecność');
    expect(eventTitle({ ...leave, type: 'remote_work', halfDay: true })).toBe('Anna Kowalska: praca zdalna (pół dnia)');
    expect(eventTitle({ ...leave, type: 'on_demand', halfDay: true })).toBe('Anna Kowalska: urlop (pół dnia)');
  });

  it('is a whole-day event ending the day after the last day, without the note', () => {
    const event = toEvent(leave, 'https://hub.example');
    expect(event.start).toEqual({ date: '2026-12-28' });
    expect(event.end).toEqual({ date: '2027-01-01' });
    expect(event.transparency).toBe('transparent');
    expect(JSON.stringify(event)).not.toContain('note');
  });

  it('names the colleague who covers the e-mails in the description', () => {
    expect(toEvent({ ...leave, delegateName: 'Jan Nowak' }, 'https://hub.example').description).toMatch(/^Zastępuje \(maile\): Jan Nowak\n\n/);
    expect(toEvent(leave, 'https://hub.example').description).not.toContain('Zastępuje');
  });

  it('is off without both settings or with a broken key', () => {
    expect(calendarConfig({})).toBeNull();
    expect(calendarConfig({ GOOGLE_CALENDAR_ID: 'x@group.calendar.google.com', GOOGLE_SERVICE_ACCOUNT: 'not json' })).toBeNull();
    const config = calendarConfig({ GOOGLE_CALENDAR_ID: 'x', GOOGLE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'sa@p.iam.gserviceaccount.com', private_key: 'a\\nb' }) });
    expect(config).toEqual({ calendarId: 'x', email: 'sa@p.iam.gserviceaccount.com', key: 'a\nb' });
  });
});

describe('events for the dashboard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('is null without the settings', async () => {
    vi.stubEnv('GOOGLE_CALENDAR_ID', '');
    expect(await listEvents('2026-11-23T23:00:00.000Z', '2026-11-30T23:00:00.000Z')).toBeNull();
  });

  it('sends titles, times, places and descriptions (the details window, 1.12.2026), hides private events and leaves out the copies of Leave', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'team@example.com');
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT', JSON.stringify({ client_email: 'hub@example.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
    const items = [
      { id: 'a', summary: 'Meeting Board', start: { dateTime: '2026-11-24T09:00:00+01:00' }, end: { dateTime: '2026-11-24T10:00:00+01:00' }, location: 'Rzeszów', description: 'Agenda' },
      { id: 'b', summary: 'Doctor', visibility: 'private', location: 'Clinic', description: 'secret', start: { dateTime: '2026-11-25T10:00:00+01:00' }, end: { dateTime: '2026-11-25T11:00:00+01:00' } },
      { id: 'c', summary: 'Anna: urlop', start: { date: '2026-11-26' }, end: { date: '2026-11-27' }, extendedProperties: { private: { source: 'nutri-hub-leave' } } },
      { id: 'd', status: 'cancelled', start: { date: '2026-11-26' }, end: { date: '2026-11-27' } },
      { id: 'e', start: { date: '2026-11-27' }, end: { date: '2026-11-28' } },
    ];
    const fetchMock = vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.includes('oauth2') ? { access_token: 't', expires_in: 3600 } : { items }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const events = await listEvents('2026-11-23T23:00:00.000Z', '2026-11-30T23:00:00.000Z');
    expect(events).toEqual([
      { id: 'a', title: 'Meeting Board', start: '2026-11-24T09:00:00+01:00', end: '2026-11-24T10:00:00+01:00', allDay: false, location: 'Rzeszów', description: 'Agenda' },
      { id: 'b', title: 'Private event', start: '2026-11-25T10:00:00+01:00', end: '2026-11-25T11:00:00+01:00', allDay: false, location: null, description: null },
      { id: 'e', title: '(No title)', start: '2026-11-27', end: '2026-11-28', allDay: true, location: null, description: null },
    ]);
    const listUrl = String(fetchMock.mock.calls.at(-1)?.[0]);
    expect(listUrl).toContain('singleEvents=true');
    expect(listUrl).toContain('calendars/team%40example.com/events');
  });
});

describe('writing outside production', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('writes only in production', async () => {
    expect(writesCalendar({ VERCEL_ENV: 'production' })).toBe(true);
    expect(writesCalendar({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(writesCalendar({})).toBe(false);
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('GOOGLE_CALENDAR_ID', 'team@example.com');
    vi.stubEnv('GOOGLE_SERVICE_ACCOUNT', JSON.stringify({ client_email: 'a@b.c', private_key: 'x' }));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await syncToCalendar([leave], 'https://hub.test')).toEqual({ synced: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Add event (30.11.2026)', () => {
  it('writes the author in the description and in a private property, timed events in Polish time', () => {
    const body = newEventBody(
      { title: 'Board meeting', allDay: false, start: '2026-12-01T08:30:00.000Z', end: '2026-12-01T10:00:00.000Z', location: null, description: 'Budget', everyone: false, label: null },
      { id: 'u1', name: 'Anna Kowalska' },
      'https://hub.example',
    );
    expect(body).toEqual({
      summary: 'Board meeting',
      description: 'Budget\n\nDodane w Intranecie Nutri Partners przez Anna Kowalska: https://hub.example',
      start: { dateTime: '2026-12-01T08:30:00.000Z', timeZone: 'Europe/Warsaw' },
      end: { dateTime: '2026-12-01T10:00:00.000Z', timeZone: 'Europe/Warsaw' },
      extendedProperties: { private: { source: 'nutri-hub-event', createdBy: 'u1', everyone: '0', label: '' } },
    });
    const allDay = newEventBody({ title: 'Fair', allDay: true, start: '2026-12-01', end: '2026-12-04', location: 'Poznań', description: null, everyone: true, label: 'a1b2c3d4-0000-4000-8000-000000000001' }, { id: 'u1', name: 'A' }, 'https://hub.example', '11');
    expect([allDay.start, allDay.end, allDay.location, allDay.extendedProperties.private.everyone]).toEqual([{ date: '2026-12-01' }, { date: '2026-12-04' }, 'Poznań', '1']);
    // A label (9.12.2026): its id in the private properties, its colour as the event's colour in Google.
    expect([allDay.colorId, allDay.extendedProperties.private.label]).toEqual(['11', 'a1b2c3d4-0000-4000-8000-000000000001']);
    const weekly = newEventBody({ title: 'Stand-up', allDay: true, start: '2026-12-01', end: '2026-12-02', location: null, description: null, recurrence: ['RRULE:FREQ=WEEKLY'], everyone: false, label: null }, { id: 'u1', name: 'A' }, 'https://hub.example');
    expect(weekly.recurrence).toEqual(['RRULE:FREQ=WEEKLY']);
  });
});

describe('editing an event made in Google (administrators, 9.12.2026)', () => {
  const google = { title: 'PN training', allDay: false, start: '2026-12-10T09:00:00+01:00', end: '2026-12-10T10:00:00+01:00', location: 'Gym', description: '<b>Bring shoes</b>', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,TH'], everyone: true, label: null };
  const before = eventForm(google);
  const patch = (changes: Record<string, unknown>, color: string | null = null, visibility: string | null = 'public') => {
    const after = { ...before, ...changes };
    return googleEventPatch(before, after, cleanEvent(after), color, visibility);
  };

  it('sends nothing when nothing changed, so the repeat, guests and HTML description set in Google stay', () => {
    expect(before.repeatsOther).toBe(true);
    expect(patch({})).toEqual({});
  });

  it('sends only the title when only the title changed', () => {
    expect(patch({ title: 'PN KR training' })).toEqual({ summary: 'PN KR training' });
  });

  it('sends the start and end when the time changed', () => {
    expect(patch({ startTime: '08:30' })).toEqual({
      start: { dateTime: '2026-12-10T07:30:00.000Z', timeZone: 'Europe/Warsaw', date: null },
      end: { dateTime: '2026-12-10T09:00:00.000Z', timeZone: 'Europe/Warsaw', date: null },
    });
  });

  it('a label sets its colour; unticking "Visible to everyone" makes a public event default again', () => {
    expect(patch({ label: '11111111-2222-4333-8444-555555555555' }, '3')).toEqual({
      extendedProperties: { private: { everyone: '1', label: '11111111-2222-4333-8444-555555555555' } },
      colorId: '3',
    });
    expect(patch({ everyone: false })).toEqual({ extendedProperties: { private: { everyone: '0', label: '' } }, visibility: 'default' });
  });

  it('a repeat chosen in the form replaces the one from Google', () => {
    expect(patch({ repeat: 'none' })).toEqual({});
    expect(patch({ repeat: 'daily' })).toEqual({ recurrence: ['RRULE:FREQ=DAILY'] });
  });
});
