//   GET /api/leave/employees → EmployeesResponse   (administrators and Leave administration, leave-admin)
//   PUT /api/leave/employees  body EmployeeSettingsUpdate → { ok: true }
//
// Each person's yearly leave, first year tracked and the days carried over into it, plus the days granted
// for the current year, the manager (read only: set in User management, profiles.manager_id), and whether the person approves everyone's business trips (besides the manager and the
// administrators) and whether their own requests need no approval (administrators only). Everyone with access to Leave is listed; people never set up show the defaults.
// In December also the days for the next year (nextLeaveYear): a row in leave_allowances only when they differ from
// "Days a year", so that a later change of "Days a year" still applies to that year.

import { nextLeaveYear } from '../../shared/leave.js';
import type { EmployeeRow, EmployeeSettingsUpdate, EmployeesResponse } from '../../shared/leaveApi.js';
import { requireApp } from '../_lib/auth.js';
import { appUrl, handle, HttpError, json, readJson } from '../_lib/http.js';
import { allSettings, balances, isSaved, managesLeave, noApprovalPeople, settingsFor, todayInPoland, tripApprovers } from '../_lib/leave.js';
import { settingsChanged } from '../_lib/leaveNotices.js';
import { notify } from '../_lib/notifications.js';
import { appPeople, toPerson } from '../_lib/people.js';
import { db } from '../_lib/supabase.js';

async function requireAdmin(request: Request) {
  const viewer = await requireApp(request, 'leave');
  if (!managesLeave(viewer)) throw new HttpError(403, 'Only administrators and Leave administration can manage leave settings.');
  return viewer;
}

const halfDays = (value: unknown, max: number): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= max && Number.isInteger(n * 2) ? n : null;
};

/** Days set ahead for the next year, by person (none outside December). */
async function nextYearAllowances(nextYear: number | null, userId?: string): Promise<Map<string, number>> {
  if (nextYear === null) return new Map();
  let query = db().from('leave_allowances').select('user_id, days').eq('year', nextYear);
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) throw error;
  return new Map((data ?? []).map((row) => [String(row.user_id), Number(row.days)]));
}

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    await requireAdmin(request);
    const today = todayInPoland();
    const year = Number(today.slice(0, 4));
    const nextYear = nextLeaveYear(today);
    const [people, settings, trips, noApproval, next] = await Promise.all([
      appPeople('leave'),
      allSettings(),
      tripApprovers(),
      noApprovalPeople(),
      nextYearAllowances(nextYear),
    ]);
    const byId = new Map(people.map((p) => [p.id, p]));
    const all = new Map(people.map((p) => [p.id, settingsFor(settings.get(p.id), year)]));
    const balanceById = await balances(
      people.map((p) => p.id),
      year,
      all,
    );
    const employees: EmployeeRow[] = people.map((p) => {
      const s = all.get(p.id)!;
      const manager = s.managerId ? byId.get(s.managerId) : undefined;
      return {
        person: toPerson(p),
        isAdmin: p.isAdmin,
        managesLeave: managesLeave(p),
        configured: isSaved(settings.get(p.id)),
        settings: s,
        manager: manager ? toPerson(manager) : null,
        balance: balanceById.get(p.id)!,
        approvesTrips: trips.has(p.id),
        noApproval: noApproval.has(p.id),
        nextAllowance: nextYear === null ? null : (next.get(p.id) ?? s.annualDays),
      };
    });
    const response: EmployeesResponse = { year, nextYear, employees };
    return json(response);
  });
}

export function PUT(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireAdmin(request);
    const body = await readJson<Partial<EmployeeSettingsUpdate>>(request);
    const today = todayInPoland();
    const year = Number(today.slice(0, 4));
    const nextYear = nextLeaveYear(today);
    const people = await appPeople('leave');
    const userId = String(body.userId ?? '');
    if (!people.some((p) => p.id === userId)) throw new HttpError(404, 'This person has no access to Leave.');
    const annualDays = halfDays(body.annualDays, 60);
    const allowance = halfDays(body.allowance, 60);
    const carriedOver = halfDays(body.carriedOver, 999);
    const startYear = Number(body.startYear);
    // Left out (or outside December): the days for the next year stay as they are.
    const nextAllowance = nextYear !== null && body.nextAllowance !== undefined ? halfDays(body.nextAllowance, 60) : undefined;
    if (annualDays === null || allowance === null || nextAllowance === null) throw new HttpError(400, 'Days of leave: a number from 0 to 60, in half days.');
    if (carriedOver === null) throw new HttpError(400, 'Days carried over: a number from 0, in half days.');
    // The next year too: someone hired in December who starts in January (Add user).
    if (!Number.isInteger(startYear) || startYear < 2020 || startYear > year + 1) throw new HttpError(400, `First year: 2020 to ${year + 1}.`);

    const [before, { data: allowanceRow, error: readError }, trips, noApproval, next] = await Promise.all([
      allSettings().then((all) => settingsFor(all.get(userId), year)),
      db().from('leave_allowances').select('days').eq('user_id', userId).eq('year', year).maybeSingle(),
      tripApprovers(),
      noApprovalPeople(),
      nextYearAllowances(nextYear, userId),
    ]);
    if (readError) throw readError;
    // Leave without approval: only administrators change it (Leave administration could otherwise skip approvals).
    const wasNoApproval = noApproval.has(userId);
    const noApprovalNow = typeof body.noApproval === 'boolean' ? body.noApproval : wasNoApproval;
    if (noApprovalNow !== wasNoApproval && !viewer.isAdmin) throw new HttpError(403, 'Only administrators can change leave without approval.');
    const beforeAllowance = allowanceRow ? Number(allowanceRow.days) : before.annualDays;

    const { error } = await db().from('leave_settings').upsert({
      user_id: userId,
      annual_days: annualDays,
      start_year: startYear,
      carried_over: carriedOver,
      updated_at: new Date().toISOString(),
      updated_by: viewer.id,
    });
    if (error) throw error;
    // Years before the first one tracked no longer count; the current year gets the days given.
    const { error: cleanError } = await db().from('leave_allowances').delete().eq('user_id', userId).lt('year', startYear);
    if (cleanError) throw cleanError;
    const { error: allowanceError } = await db().from('leave_allowances').upsert({ user_id: userId, year, days: allowance }, { onConflict: 'user_id,year' });
    if (allowanceError) throw allowanceError;
    const beforeNext = next.get(userId) ?? before.annualDays;
    if (nextYear !== null && nextAllowance !== undefined) {
      // The same as "Days a year": no row, so a later change of "Days a year" still applies to that year.
      const { error: nextError } =
        nextAllowance === annualDays
          ? await db().from('leave_allowances').delete().eq('user_id', userId).eq('year', nextYear)
          : await db().from('leave_allowances').upsert({ user_id: userId, year: nextYear, days: nextAllowance }, { onConflict: 'user_id,year' });
      if (nextError) throw nextError;
    }
    // What the next year gets now: its own days, or (without them) "Days a year".
    const afterNext = nextAllowance ?? (next.has(userId) ? beforeNext : annualDays);
    const approvesTrips = typeof body.approvesTrips === 'boolean' ? body.approvesTrips : trips.has(userId);
    if (approvesTrips !== trips.has(userId)) {
      const { error: tripError } = approvesTrips
        ? await db().from('leave_trip_approvers').upsert({ user_id: userId, added_by: viewer.id })
        : await db().from('leave_trip_approvers').delete().eq('user_id', userId);
      if (tripError) throw tripError;
    }

    if (noApprovalNow !== wasNoApproval) {
      const { error: noApprovalError } = noApprovalNow
        ? await db().from('leave_no_approval').upsert({ user_id: userId, added_by: viewer.id })
        : await db().from('leave_no_approval').delete().eq('user_id', userId);
      if (noApprovalError) throw noApprovalError;
    }

    // L11: the person learns what changed (README "Powiadomienia").
    const changes = [
      ...(before.annualDays !== annualDays ? [`Days of leave a year: ${annualDays}`] : []),
      ...(before.carriedOver !== carriedOver || before.startYear !== startYear ? [`Days carried over into ${startYear}: ${carriedOver}`] : []),
      ...(beforeAllowance !== allowance ? [`Days for ${year}: ${allowance}`] : []),
      ...(nextYear !== null && afterNext !== beforeNext && !(before.annualDays !== annualDays && afterNext === annualDays) ? [`Days for ${nextYear}: ${afterNext}`] : []),
      ...(approvesTrips !== trips.has(userId) ? [approvesTrips ? "You now approve everyone's business trips" : "You no longer approve everyone's business trips"] : []),
      ...(noApprovalNow !== wasNoApproval ? [noApprovalNow ? 'Your leave is now approved without a request' : 'Your leave requests now go to your manager again'] : []),
    ];
    const owner = people.find((p) => p.id === userId)!;
    const admin = people.find((p) => p.id === viewer.id) ?? { id: viewer.id, email: viewer.email, name: viewer.email };
    for (const notice of settingsChanged(owner, admin, changes)) await notify(appUrl(request), notice);
    return json({ ok: true });
  });
}
