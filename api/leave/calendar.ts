//   GET /api/leave/calendar?month=YYYY-MM → CalendarResponse (shared/leaveApi.ts)
//
// Everyone sees who is away (approved leave) without the type; the person, their manager and administrators also
// see the type and the pending requests. Remote work is not an absence: everyone sees it as such (WORKING_TYPES).

import { eachDate, isWorkingType, polishHolidays, type LeaveType } from '../../shared/leave.js';
import type { CalendarEntry, CalendarResponse } from '../../shared/leaveApi.js';
import { requireApp } from '../_lib/auth.js';
import { handle, HttpError, json } from '../_lib/http.js';
import { allSettings, seesType, todayInPoland, tripApprovers } from '../_lib/leave.js';
import { appPeople, toPerson } from '../_lib/people.js';
import { db } from '../_lib/supabase.js';

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireApp(request, 'leave');
    const today = todayInPoland();
    const month = new URL(request.url).searchParams.get('month') ?? today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Invalid month.');
    const [year, monthNumber] = month.split('-').map(Number);
    const first = `${month}-01`;
    const last = `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, '0')}`;

    const [people, settings, trips, { data, error }] = await Promise.all([
      appPeople('leave'),
      allSettings(),
      tripApprovers(),
      db()
        .from('leave_requests')
        .select('user_id, type, start_date, end_date, half_day, status, delegate_id')
        .in('status', ['approved', 'pending'])
        .lte('start_date', last)
        .gte('end_date', first),
    ]);
    if (error) throw error;

    const names = new Map(people.map((p) => [p.id, toPerson(p).name]));
    const entries: CalendarEntry[] = [];
    for (const row of data ?? []) {
      const ownerId = String(row.user_id);
      const detailed = seesType(viewer, ownerId, settings.get(ownerId), { type: String(row.type), tripApprovers: trips });
      if (row.status === 'pending' && !detailed) continue;
      const shown = detailed || isWorkingType(row.type);
      entries.push({
        personId: ownerId,
        start: String(row.start_date),
        end: String(row.end_date),
        halfDay: Boolean(row.half_day),
        status: row.status as CalendarEntry['status'],
        type: shown ? (row.type as LeaveType) : null,
        delegate: row.delegate_id ? names.get(String(row.delegate_id)) ?? null : null,
      });
    }

    const holidays = eachDate(first, last).filter((d) => polishHolidays(year).has(d));
    const response: CalendarResponse = { month, today, people: people.map(toPerson), entries, holidays };
    return json(response);
  });
}
