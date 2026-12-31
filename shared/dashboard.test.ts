import { describe, expect, it } from 'vitest';
import { addsCalendarEvents, seesDeliveries, calendarDays, eventDescription, canSeeWidget, dayOf, isDay, seesFullCalendar, shiftDay, type CalendarItem, isMonth, monthGrid, monthLabel, monthOf, monthStart, rank, shiftMonth, summarize, type ContractRow, type LeaderboardPerson } from './dashboard';

const viewer = (role: 'admin' | 'user', department: string | null, apps: string[] = []) => ({ role, department, apps });

describe('canSeeWidget', () => {
  it('shows Team results to people with Sales performance, whatever their department', () => {
    expect(canSeeWidget(viewer('admin', null), 'team')).toBe(true);
    expect(canSeeWidget(viewer('user', null, ['sales']), 'team')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Board'), 'team')).toBe(false);
    expect(canSeeWidget(viewer('user', 'Trade'), 'team')).toBe(false);
    expect(canSeeWidget(viewer('admin', null), 'team', false)).toBe(false);
  });

  it('shows Recruitment only to the people who open the module, where it is on', () => {
    expect(canSeeWidget(viewer('admin', null), 'recruitment')).toBe(true);
    expect(canSeeWidget(viewer('user', null, ['recruitment']), 'recruitment')).toBe(true);
    expect(canSeeWidget(viewer('user', null, ['recruitment-admin']), 'recruitment')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Board', ['sales', 'leave']), 'recruitment')).toBe(false);
    expect(canSeeWidget(viewer('admin', null), 'recruitment', false)).toBe(false);
  });

  it('shows deliveries to the people who see Contracts → Deliveries, when Contracts is on', () => {
    expect(canSeeWidget(viewer('admin', null), 'deliveries')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Logistics', ['contracts-view']), 'deliveries')).toBe(true);
    expect(canSeeWidget(viewer('user', null, ['contracts-admin']), 'deliveries')).toBe(true);
    expect(canSeeWidget(viewer('user', null, ['contracts-sign']), 'deliveries')).toBe(true);
    // Traders see their own contracts' deliveries (10.12.2026); packing alone does not open Deliveries.
    expect(canSeeWidget(viewer('user', 'Trade', ['contracts']), 'deliveries')).toBe(true);
    expect(canSeeWidget(viewer('user', null, ['contracts-packing']), 'deliveries')).toBe(false);
    expect(canSeeWidget(viewer('user', 'Logistics', ['contracts-view']), 'deliveries', false)).toBe(false);
    expect(seesDeliveries({ role: 'user', apps: [] })).toBe(false);
  });

  it('shows the company contracts to administrators, Board and Administration only', () => {
    expect(canSeeWidget(viewer('admin', null), 'contracts')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Board'), 'contracts')).toBe(true);
    expect(canSeeWidget(viewer('user', 'administration'), 'contracts')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Trade'), 'contracts')).toBe(false);
    expect(canSeeWidget(viewer('user', null), 'contracts')).toBe(false);
  });

  it('shows the leaderboard to the sales side, as the intranet did', () => {
    expect(canSeeWidget(viewer('user', 'Trade'), 'leaderboard')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Administration'), 'leaderboard')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Board'), 'leaderboard')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Logistics'), 'leaderboard')).toBe(false);
    expect(canSeeWidget(viewer('user', null), 'leaderboard')).toBe(false);
  });

  it('shows news to people with News, where the module is on', () => {
    expect(canSeeWidget(viewer('user', null, ['news']), 'news')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Trade'), 'news')).toBe(false);
    expect(canSeeWidget(viewer('admin', null), 'news', false)).toBe(false);
  });

  it('shows the calendar to people with Leave and to those who see the company calendar', () => {
    expect(canSeeWidget(viewer('user', 'Trade', ['leave']), 'calendar')).toBe(true);
    expect(canSeeWidget(viewer('user', 'Trade', ['leave']), 'calendar', false)).toBe(false);
    expect(canSeeWidget(viewer('user', 'Trade'), 'calendar')).toBe(false);
    expect(canSeeWidget(viewer('user', 'Administration'), 'calendar', false)).toBe(false);
    expect(canSeeWidget(viewer('admin', null), 'calendar', false)).toBe(true);
  });

  it('keeps the whole company calendar (private entries, types of leave) to administrators and "Full calendar"', () => {
    expect(seesFullCalendar(viewer('admin', null))).toBe(true);
    expect(seesFullCalendar(viewer('user', 'Trade', ['calendar-all']))).toBe(true);
    expect(seesFullCalendar(viewer('user', 'Board'))).toBe(false);
    expect(seesFullCalendar(viewer('user', 'Administration', ['leave']))).toBe(false);
    expect(canSeeWidget(viewer('user', 'Trade', ['calendar-all']), 'calendar', false)).toBe(true);
  });

  it('lets people with "Add calendar events" add events, without showing them the company calendar', () => {
    expect(addsCalendarEvents(viewer('admin', null))).toBe(true);
    expect(addsCalendarEvents(viewer('user', 'Board'))).toBe(false);
    expect(addsCalendarEvents(viewer('user', 'Trade', ['calendar-events']))).toBe(true);
    expect(seesFullCalendar(viewer('user', 'Trade', ['calendar-events']))).toBe(false);
    expect(canSeeWidget(viewer('user', 'Trade', ['calendar-events']), 'calendar', false)).toBe(true);
  });
});

describe('calendar', () => {
  const item = (patch: Partial<CalendarItem> & Pick<CalendarItem, 'id' | 'start' | 'end'>): CalendarItem => ({
    kind: 'event', title: patch.id, detail: null, allDay: false, location: null, ...patch,
  });

  it('works with days in Polish time', () => {
    expect(dayOf(new Date('2026-11-24T23:30:00Z'))).toBe('2026-11-25');
    expect(shiftDay('2026-11-30', 1)).toBe('2026-12-01');
    expect(shiftDay('2026-01-01', -1)).toBe('2025-12-31');
    expect(isDay('2026-02-29')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('2026-11-24')).toBe(true);
  });

  it('puts each entry on the days it lasts, holidays and all-day entries first, then by time', () => {
    const days = calendarDays('2026-11-24', [
      item({ id: 'board', start: '2026-11-24T09:00:00+01:00', end: '2026-11-24T10:00:00+01:00' }),
      item({ id: 'early', start: '2026-11-24T08:00:00+01:00', end: '2026-11-24T09:00:00+01:00' }),
      item({ id: 'away', kind: 'absence', allDay: true, start: '2026-11-24', end: '2026-11-26' }),
      item({ id: 'late', start: '2026-11-25T23:30:00+01:00', end: '2026-11-26T00:30:00+01:00' }),
      item({ id: 'xmas', kind: 'holiday', allDay: true, start: '2026-11-30', end: '2026-12-01' }),
    ]);
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.items.map((i) => i.id))).toEqual([
      ['away', 'early', 'board'],
      ['away', 'late'],
      ['late'],
      [],
      [],
      [],
      ['xmas'],
    ]);
  });
});

describe('months', () => {
  it('reads the month in Polish time', () => {
    expect(monthOf(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12');
    expect(monthOf(new Date('2026-07-31T21:59:00Z'))).toBe('2026-07');
  });

  it('moves between months across years', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-11', 0)).toBe('2026-11');
  });

  it('starts a month at midnight in Warsaw, in winter and in summer', () => {
    expect(monthStart('2026-11')).toBe('2026-10-31T23:00:00.000Z');
    expect(monthStart('2026-07')).toBe('2026-06-30T22:00:00.000Z');
  });

  it('checks and names months', () => {
    expect(isMonth('2026-11')).toBe(true);
    expect(isMonth('2026-13')).toBe(false);
    expect(isMonth('2026-1')).toBe(false);
    expect(monthLabel('2026-11')).toBe('November 2026');
  });
});

const row = (over: Partial<ContractRow>): ContractRow => ({
  contract_id: 'x',
  contract_type: 'S',
  status: 'Approved',
  owner_name: 'Anna Nowak',
  created_at: '2026-11-03T10:00:00Z',
  value_eur: 1000,
  ...over,
});

describe('summarize', () => {
  it('counts sales and purchases, sums EUR and compares with the month before', () => {
    const now = [
      row({ value_eur: '1200.40' }),
      row({ value_eur: 800 }),
      row({ contract_type: 'P', status: 'Pending', value_eur: 500 }),
      row({ contract_type: 'P', status: 'Pending Assignment', value_eur: null }),
    ];
    const before = [row({}), row({ contract_type: 'P' })];
    expect(summarize('2026-11', now, before)).toEqual({
      month: '2026-11',
      sales: { count: 2, eur: 2000 },
      purchases: { count: 2, eur: 500 },
      pending: 2,
      withoutEur: 1,
      previous: { month: '2026-10', sales: { count: 1, eur: 1000 }, purchases: { count: 1, eur: 1000 } },
    });
  });

  it("counts the hub's contracts with the intranet's; those before the signature are waiting", () => {
    const now = [
      row({ source: 'intranet' }),
      row({ source: 'hub', contract_type: 'P', status: 'signed', value_eur: '1400.00' }),
      row({ source: 'hub', contract_type: 'P', status: 'client_signed', value_eur: 600 }),
      row({ source: 'hub', status: 'admin_review' }),
      row({ source: 'hub', status: 'signature' }),
      row({ source: 'hub', status: 'board' }),
      row({ source: 'hub', status: 'returned' }),
    ];
    const summary = summarize('2026-11', now, []);
    expect(summary.sales).toEqual({ count: 5, eur: 5000 });
    expect(summary.purchases).toEqual({ count: 2, eur: 2000 });
    expect(summary.pending).toBe(4);
  });
});

describe('rank', () => {
  const person = (id: string, name: string, department: string | null): LeaderboardPerson => ({ id, name, department, jobTitle: null, avatarUrl: null });
  const people = [
    person('1', 'Anna Nowak', 'Trade'),
    person('2', 'Jan Kowalski', 'Trade'),
    person('3', 'Ewa Zając', 'Trade'),
    person('4', 'Piotr Lis', 'Trade'),
    person('5', 'Kacper Prezes', 'Board'),
    person('6', 'Ola Biuro', 'Administration'),
    person('7', 'Marek Logistyka', null),
  ];
  const rows = [
    row({ owner_name: 'Jan Kowalski' }),
    row({ owner_name: 'jan  kowalski ', contract_type: 'P' }),
    row({ owner_name: 'Anna Nowak' }),
    row({ owner_name: 'Kacper Prezes' }),
    row({ owner_name: 'Marek Logistyka' }),
    row({ owner_name: 'Someone Without Account' }),
  ];

  it('counts sales and purchase contracts by owner, most first, then by name; the Board is left out', () => {
    const board = rank(people, rows, true, '2026-11');
    expect(board.entries.map((e) => [e.name, e.contracts])).toEqual([
      ['Jan Kowalski', 2],
      ['Anna Nowak', 1],
      ['Marek Logistyka', 1],
      ['Ewa Zając', 0],
      ['Piotr Lis', 0],
    ]);
  });

  it('shows others the people with contracts and always the top three', () => {
    const few = [row({ owner_name: 'Piotr Lis' })];
    expect(rank(people, few, false, '2026-11').entries.map((e) => e.name)).toEqual(['Piotr Lis', 'Anna Nowak', 'Ewa Zając']);
    expect(rank(people, rows, false, '2026-11').entries.map((e) => e.name)).toEqual(['Jan Kowalski', 'Anna Nowak', 'Marek Logistyka']);
  });
});

describe('cleanEvent (Add event, 30.11.2026)', () => {
  it('turns a timed event into ISO times in Polish time (winter and summer)', async () => {
    const { cleanEvent } = await import('./dashboard');
    expect(cleanEvent({ title: ' Board meeting ', date: '2026-12-01', allDay: false, startTime: '09:30', endTime: '11:00', location: 'Rzeszów' })).toEqual({
      title: 'Board meeting', allDay: false, start: '2026-12-01T08:30:00.000Z', end: '2026-12-01T10:00:00.000Z', location: 'Rzeszów', description: null, everyone: false, label: null,
    });
    expect(cleanEvent({ title: 'Party', date: '2026-12-18', allDay: true, everyone: true }).everyone).toBe(true);
    expect(cleanEvent({ title: 'Trip', date: '2027-06-01', allDay: false, startTime: '08:00', endTime: '09:00' }).start).toBe('2027-06-01T06:00:00.000Z');
  });

  it('keeps all-day events as dates, with the day after the last day as the end', async () => {
    const { cleanEvent } = await import('./dashboard');
    const event = cleanEvent({ title: 'Fair', date: '2026-12-01', endDate: '2026-12-03', allDay: true });
    expect([event.start, event.end, event.allDay]).toEqual(['2026-12-01', '2026-12-04', true]);
  });

  it('refuses what Google would not take or what makes no sense', async () => {
    const { cleanEvent } = await import('./dashboard');
    expect(() => cleanEvent({ title: '  ', date: '2026-12-01', allDay: true })).toThrow('Give the event a title.');
    expect(() => cleanEvent({ title: 'X', date: '2026-13-01', allDay: true })).toThrow('Choose the day');
    expect(() => cleanEvent({ title: 'X', date: '2026-12-02', endDate: '2026-12-01', allDay: true })).toThrow('cannot end before');
    expect(() => cleanEvent({ title: 'X', date: '2026-12-01', allDay: false, startTime: '10:00', endTime: '09:00' })).toThrow('end after it starts');
    expect(() => cleanEvent({ title: 'X', date: '2026-12-01', allDay: false })).toThrow('start and end time');
    expect(() => cleanEvent({ title: 'X'.repeat(201), date: '2026-12-01', allDay: true })).toThrow('up to 200');
    expect(() => cleanEvent({ title: 'X', date: '2026-12-01', endDate: '2027-03-01', allDay: true })).toThrow('up to 60 days');
  });

  it('repeats an event with an RRULE, until the end of the last day in Poland', async () => {
    const { cleanEvent } = await import('./dashboard');
    const weekly = cleanEvent({ title: 'Stand-up', date: '2026-12-01', allDay: false, startTime: '09:00', endTime: '09:15', repeat: 'weekly', repeatUntil: '2027-01-31' });
    expect(weekly.recurrence).toEqual(['RRULE:FREQ=WEEKLY;UNTIL=20270131T225959Z']);
    expect(cleanEvent({ title: 'Payday', date: '2026-12-10', allDay: true, repeat: 'monthly' }).recurrence).toEqual(['RRULE:FREQ=MONTHLY']);
    expect(cleanEvent({ title: 'X', date: '2026-12-01', allDay: true, repeat: 'weekdays', repeatUntil: '2026-12-31' }).recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20261231']);
    expect(cleanEvent({ title: 'X', date: '2026-12-01', allDay: true, repeat: 'none' }).recurrence).toBeUndefined();
    expect(() => cleanEvent({ title: 'X', date: '2026-12-01', allDay: true, repeat: 'hourly' })).toThrow('how the event repeats');
    expect(() => cleanEvent({ title: 'X', date: '2026-12-01', endDate: '2026-12-02', allDay: true, repeat: 'weekly' })).toThrow('same day');
    expect(() => cleanEvent({ title: 'X', date: '2026-12-01', allDay: true, repeat: 'weekly', repeatUntil: '2026-11-30' })).toThrow('cannot end before');
  });

  it('fills "Edit event" from what Google keeps, without the line of the hub', async () => {
    const { eventForm, cleanEvent } = await import('./dashboard');
    const timed = cleanEvent({ title: 'Stand-up', date: '2026-12-01', allDay: false, startTime: '09:00', endTime: '09:15', repeat: 'weekdays', repeatUntil: '2027-01-31', location: 'Office', description: 'Daily' });
    expect(eventForm({ ...timed, description: 'Daily\n\nDodane w centrum aplikacji Nutri Partners przez A: https://hub.example' })).toEqual({
      title: 'Stand-up', allDay: false, date: '2026-12-01', endDate: '2026-12-01', startTime: '09:00', endTime: '09:15',
      location: 'Office', description: 'Daily', repeat: 'weekdays', repeatUntil: '2027-01-31', repeatsOther: false, everyone: false, label: '', guests: [],
    });
    // Events added after the rename to Intranet (1.12.2026) carry the new line; it is cut off too.
    expect(eventForm({ ...timed, description: 'Daily\n\nDodane w Intranecie Nutri Partners przez A: https://hub.example' }).description).toBe('Daily');
    // Google gives times with an offset; summer time too.
    const summer = eventForm({ title: 'X', allDay: false, start: '2027-07-01T14:30:00+02:00', end: '2027-07-01T16:00:00+02:00', location: null, description: 'Dodane w centrum aplikacji Nutri Partners przez A: x' });
    expect([summer.startTime, summer.endTime, summer.description]).toEqual(['14:30', '16:00', '']);
    const allDay = eventForm({ title: 'Fair', allDay: true, start: '2026-12-01', end: '2026-12-04', location: null, description: null, recurrence: ['RRULE:FREQ=YEARLY;UNTIL=20301201'] });
    expect([allDay.date, allDay.endDate, allDay.repeat, allDay.repeatUntil]).toEqual(['2026-12-01', '2026-12-03', 'yearly', '2030-12-01']);
    expect(eventForm({ ...allDay, start: '2026-12-01', end: '2026-12-02', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU,TH'] }).repeatsOther).toBe(true);
  });

  it('checks a label: a name and one of Google\'s colours (9.12.2026)', async () => {
    const { cleanLabel, cleanEvent } = await import('./dashboard');
    expect(cleanLabel({ name: '  Trade   fair ', color: '7' })).toEqual({ name: 'Trade fair', color: '7' });
    expect(() => cleanLabel({ name: ' ', color: '7' })).toThrow('Give the label a name.');
    expect(() => cleanLabel({ name: 'X'.repeat(41), color: '7' })).toThrow('up to 40');
    expect(() => cleanLabel({ name: 'X', color: '12' })).toThrow('Choose the colour');
    expect(cleanEvent({ title: 'X', date: '2026-12-01', allDay: true, label: 'a1b2c3d4-0000-4000-8000-000000000001' }).label).toBe('a1b2c3d4-0000-4000-8000-000000000001');
    expect(cleanEvent({ title: 'X', date: '2026-12-01', allDay: true, label: '' }).label).toBeNull();
    expect(() => cleanEvent({ title: 'X', date: '2026-12-01', allDay: true, label: 'drop table' })).toThrow('The label is invalid.');
  });

  it('links a place to Google Maps', async () => {
    const { mapsLink } = await import('./dashboard');
    expect(mapsLink('Main Street 5, Sample Town')).toBe('https://www.google.com/maps/search/?api=1&query=Main%20Street%205%2C%20Sample%20Town');
  });
});

describe('eventDescription (the details window, 1.12.2026)', () => {
  it('keeps the text and takes who added it from the line the Intranet adds', () => {
    expect(eventDescription('Bring the samples.\n\nDodane w Intranecie Nutri Partners przez Ann Example: https://example.com')).toEqual({ text: 'Bring the samples.', addedBy: 'Ann Example' });
    expect(eventDescription('Dodane w centrum aplikacji Nutri Partners przez Ann Example: https://example.com')).toEqual({ text: null, addedBy: 'Ann Example' });
  });
  it('turns the HTML of Google Calendar into lines of text, never markup', () => {
    expect(eventDescription('<b>Agenda</b><br>1. Budget &amp; plan<br/><a href="https://x.example">link</a><script>x</script>')).toEqual({
      text: 'Agenda\n1. Budget & plan\nlinkx', addedBy: null,
    });
    expect(eventDescription('<ul><li>One</li><li>Two</li></ul>').text).toBe('• One\n• Two');
  });
  it('leaves a quoted footer inside the text alone and cuts very long descriptions', () => {
    expect(eventDescription('See: Dodane w Intranecie Nutri Partners przez X: https://a').addedBy).toBeNull();
    expect(eventDescription(null)).toEqual({ text: null, addedBy: null });
    expect(eventDescription('a'.repeat(3000)).text).toHaveLength(2001);
  });
});

describe('monthGrid (the month view of the Calendar module)', () => {
  it('starts on the Monday before the 1st and ends on the Sunday after the last day', () => {
    // December 2026: Tuesday 1st … Thursday 31st.
    expect(monthGrid('2026-12')).toEqual({ from: '2026-11-30', days: 35 });
    // March 2027: Monday 1st … Wednesday 31st.
    expect(monthGrid('2027-03')).toEqual({ from: '2027-03-01', days: 35 });
    // February 2027: Monday 1st … Sunday 28th, exactly four weeks.
    expect(monthGrid('2027-02')).toEqual({ from: '2027-02-01', days: 28 });
    // August 2027: Sunday 1st … Tuesday 31st, six weeks.
    expect(monthGrid('2027-08')).toEqual({ from: '2027-07-26', days: 42 });
  });
});
