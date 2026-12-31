// The daily run (Vercel Cron, vercel.json → GET /api/daily, rewritten to api/sso.ts because of the 12-function limit).
// Reminders that depend on the date (README "Powiadomienia"): L9 a request waiting 2 working days, L10 people starting
// leave on the next working day; K8/K9 contracts that wait at a step; K11 the delivery plan for logistics; R5 complaints where nothing happens; Recruitment (the team's work and candidates who wait); the morning look at the day in the bell (who is away, company events); C4 results of sales contests that have ended; company mailboxes that are filling up. Vercel calls it with "Authorization: Bearer $CRON_SECRET".

import { isAvailable, toApps } from '../../shared/access.js';
import { canSeeWidget, dayStart, shiftDay } from '../../shared/dashboard.js';
import { formatRange, isWorkingDay, isWorkingType, parseDate, toIso, type LeaveType } from '../../shared/leave.js';
import { reconcileAllAwayMail, syncAllForwards } from './awayMail.js';
import { mailboxWarnings } from './companyMailbox.js';
import { closeHubSpotTodos } from './hubspotAccounts.js';
import { remindEmployeeFiles } from './employeeFiles.js';
import { sendRegulatoryNews } from './regulatory.js';
import { remindOnboarding } from './onboarding.js';
import { finishContests } from './contestNotices.js';
import { remindComplaints } from './complaints.js';
import { remindContracts, remindLogistics } from './contracts.js';
import { morningDigest, type AwayToday, type DigestPerson } from './dayNotices.js';
import { guestsOf } from './calendarInvites.js';
import { calendarLeave, calendarConfig, listEvents, syncToCalendar } from './googleCalendar.js';
import { recentlyEnded } from './contests.js';
import { HttpError } from './http.js';
import { logError } from './monitoring.js';
import { allSettings, approversOf, mailedApprovers, todayInPoland, tripApprovers } from './leave.js';
import { requestWaiting, teamAwayNext, type LeaveFacts } from './leaveNotices.js';
import { notify } from './notifications.js';
import { appPeople } from './people.js';
import { db } from './supabase.js';
import { commissionNotices } from './commissions.js';
import { salesAvailable } from './sales.js';
import { recruitmentRetention } from './recruitment.js';
import { remindRecruitment } from './recruitmentNotices.js';
import { apexRetention } from './apexChat.js';
import { reviewPending, reviewRetention, weeklySummary } from './apexInsights.js';
import { generateMonth, listReports } from './salesReports.js';
import { monthNameEn, previousMonth } from '../../shared/salesReports.js';

/** The working day after `day` (YYYY-MM-DD). */
export function nextWorkingDay(day: string): string {
  const date = parseDate(day)!;
  do date.setUTCDate(date.getUTCDate() + 1);
  while (!isWorkingDay(date));
  return toIso(date);
}

/** The day `n` working days before `day`. */
export function workingDaysBefore(day: string, n: number): string {
  const date = parseDate(day)!;
  let left = n;
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() - 1);
    if (isWorkingDay(date)) left--;
  }
  return toIso(date);
}

const POLAND = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' });
/** The day (YYYY-MM-DD) of a timestamp in Poland. */
export const dayInPoland = (iso: string) => POLAND.format(new Date(iso));

/** Only Vercel Cron (or someone with the secret) may start the run. */
export function checkCron(request: Request): void {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) throw new HttpError(401, 'Not allowed.');
}

const facts = (row: Record<string, unknown>): LeaveFacts => ({
  type: row.type as LeaveType,
  start: String(row.start_date),
  end: String(row.end_date),
  halfDay: Boolean(row.half_day),
  days: Number(row.days),
  note: (row.note as string | null) ?? null,
});

/**
 * The shared Google Calendar again (api/_lib/googleCalendar.ts): every approved leave that has not ended, and leave
 * cancelled in the last week. Repairs a failed call and, on the first run, copies the leave approved before.
 */
export async function resyncCalendar(baseUrl: string): Promise<number> {
  if (!calendarConfig()) return 0;
  const today = todayInPoland();
  const weekAgo = new Date(Date.now() - 8 * 86_400_000).toISOString();
  const columns = 'id, user_id, type, start_date, end_date, half_day, status, delegate_id';
  const [{ data: approved, error }, { data: cancelled, error: cancelledError }, people] = await Promise.all([
    db().from('leave_requests').select(columns).eq('status', 'approved').gte('end_date', today),
    db().from('leave_requests').select(columns).eq('status', 'cancelled').gte('decided_at', weekAgo),
    appPeople('leave'),
  ]);
  if (error) throw error;
  if (cancelledError) throw cancelledError;
  const names = new Map(people.map((p) => [p.id, p.name]));
  const rows = [...(approved ?? []), ...(cancelled ?? [])];
  const { synced } = await syncToCalendar(rows.map((row) => calendarLeave(row, names.get(String(row.user_id)) ?? 'Pracownik', row.delegate_id ? names.get(String(row.delegate_id)) ?? null : null)), baseUrl);
  return synced;
}

/** The morning look at the day in the bell (dayNotices.ts): who is away today and today's company events. */
export async function sendDigests(baseUrl: string, today: string): Promise<number> {
  const leaveOn = isAvailable('leave', process.env.VITE_HUB_MODULES);
  const { data: profiles, error } = await db().from('profiles').select('id, email, full_name, role, apps, department').is('deactivated_at', null);
  if (error) throw error;
  const people: DigestPerson[] = (profiles ?? []).map((row) => ({
    id: String(row.id),
    email: String(row.email ?? ''),
    name: (row.full_name as string | null)?.trim() || String(row.email ?? ''),
    role: row.role === 'admin' ? 'admin' : 'user',
    apps: toApps(row.apps),
    department: (row.department as string | null) ?? null,
  }));
  const names = new Map(people.map((p) => [p.id, p.name]));
  let away: AwayToday[] = [];
  if (leaveOn) {
    const { data, error: leaveError } = await db().from('leave_requests').select('user_id, type, half_day').eq('status', 'approved').lte('start_date', today).gte('end_date', today);
    if (leaveError) throw leaveError;
    // One line per person (two half days on one day = one absence); only people who still have an account.
    const byPerson = new Map<string, AwayToday>();
    for (const row of data ?? []) {
      const id = String(row.user_id);
      if (!names.has(id)) continue;
      const before = byPerson.get(id);
      const halfDay = Boolean(row.half_day) && (before?.halfDay ?? true);
      // Away if any entry of the day is an absence; remote only when all of them are remote work.
      const remote = isWorkingType(row.type) && (before?.remote ?? true);
      byPerson.set(id, { userId: id, name: names.get(id)!, halfDay, ...(remote ? { remote } : {}) });
    }
    away = [...byPerson.values()].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  }
  const events = people.some((p) => canSeeWidget(p, 'calendar', leaveOn))
    ? await listEvents(dayStart(today), dayStart(shiftDay(today, 1))).catch((e) => (logError('daily.digest', e), null))
    : null;
  // Who is invited to today's events (calendarInvites.ts): they see them even when not "Visible to everyone".
  const invited = new Map<string, Set<string>>();
  if (events?.length) {
    const guests = await guestsOf(events.map((e) => e.series ?? e.id)).catch((e) => (logError('daily.digest', e), new Map()));
    for (const [eventId, list] of guests) for (const g of list) invited.set(g.id, (invited.get(g.id) ?? new Set()).add(eventId));
  }
  let sent = 0;
  for (const person of people) {
    const notice = morningDigest(person, away, events, today, leaveOn, invited.get(person.id));
    if (notice) {
      await notify(baseUrl, notice);
      sent++;
    }
  }
  return sent;
}

/**
 * On the 1st of the month: the monthly sales reports of the month before (api/_lib/salesReports.ts), once (a month
 * that has reports is left alone; "Generate now" on the Reports tab writes them again), then a bell for the board.
 * Only where Sales performance is on and the Claude key is set.
 */
export async function monthlySalesReports(baseUrl: string, today: string): Promise<number> {
  if (today.slice(8) !== '01' || !salesAvailable() || !process.env.ANTHROPIC_API_KEY?.trim()) return 0;
  const month = previousMonth(today);
  const { reports } = await listReports(month);
  if (reports.length) return 0;
  const { written, failed } = await generateMonth(month, 'Monthly run');
  const { data: admins, error } = await db().from('profiles').select('id, email, full_name').eq('role', 'admin').is('deactivated_at', null);
  if (error) throw error;
  await notify(baseUrl, {
    module: 'sales',
    kind: 'sales.reports-ready',
    to: (admins ?? []).map((a) => ({ id: String(a.id), email: String(a.email ?? ''), name: String(a.full_name ?? a.email ?? '') })),
    title: `Sales reports for ${monthNameEn(month)} are ready to review`,
    body: failed ? `${written} written, ${failed} failed: generate those again on the Reports tab.` : `${written} reports written. Read, correct and approve them.`,
    link: `/sales/reports?month=${month}`,
  });
  return written;
}

export async function runDaily(baseUrl: string): Promise<{ reminders: number; teamAway: number; contestsEnded: number; calendar: number; digests: number; salesReports: number; recruitmentDeleted: number; mailboxWarnings: number }> {
  // The monthly sales reports take a few minutes: they run beside the rest.
  const salesReports = monthlySalesReports(baseUrl, todayInPoland()).catch((error) => (logError('daily.salesReports', error), 0));
  // C4 every day (a contest can end on a Friday): results of contests that ended recently, once each.
  const contestsEnded = await recentlyEnded()
    .then((ended) => finishContests(baseUrl, ended))
    .catch((error) => (logError('daily.contests', error), 0));
  const calendar = await resyncCalendar(baseUrl).catch((error) => (logError('daily.calendar', error), 0));
  // Out-of-office replies (awayMail.ts), every day: the next leave once the one before has ended, and failed calls again.
  await reconcileAllAwayMail(baseUrl).catch((error) => logError('daily.awayMail', error));
  // Forwarding to the colleague (n8n reads core.leave_mail_forwards in nutri-central-db): repairs a failed write.
  await syncAllForwards().catch((error) => logError('daily.forwards', error));
  // Recruitment (GDPR, every day): candidates whose time to keep the data ended are deleted, a week before a warning.
  const recruitmentDeleted = await recruitmentRetention(baseUrl)
    .then((r) => r.deleted)
    .catch((error) => (logError('daily.recruitment', error), 0));
  // Commissions of a quarter closed in NutriFlow wait for an administrator (commissions.ts, 30.12.2026).
  await commissionNotices(baseUrl).catch((error) => logError('daily.commissions', error));
  // "Create a HubSpot account": done once the person is in HubSpot (n8n copied its people an hour or two ago).
  await closeHubSpotTodos().catch((error) => logError('daily.hubspotAccounts', error));
  // Your personal Nutri APEX: conversations not used for 90 days are deleted.
  await apexRetention().catch((error) => logError('daily.apexChat', error));
  // AI Assistant Insights: answers whose review failed, old reviews, and on Mondays the week's summary.
  await reviewPending(baseUrl).catch((error) => logError('daily.apexReviews', error));
  await reviewRetention().catch((error) => logError('daily.apexReviewRetention', error));
  await weeklySummary(baseUrl).catch((error) => logError('daily.apexWeekly', error));
  const today = todayInPoland();
  if (!isWorkingDay(parseDate(today)!)) return { reminders: 0, teamAway: 0, contestsEnded, calendar, digests: 0, salesReports: await salesReports, recruitmentDeleted, mailboxWarnings: 0 };
  const digests = await sendDigests(baseUrl, today).catch((error) => (logError('daily.digest', error), 0));
  // Company mailboxes on dhosting that are filling up (companyMailbox.ts, 14.12.2026): the person and Administration.
  const mailboxWarned = await mailboxWarnings(baseUrl).catch((error) => (logError('daily.mailboxUsage', error), 0));
  const [people, settings, trips] = await Promise.all([appPeople('leave'), allSettings(), tripApprovers()]);
  const byId = new Map(people.map((p) => [p.id, p]));

  // L9: sent exactly 2 working days ago (so each request is reminded once).
  const sentOn = workingDaysBefore(today, 2);
  const { data: pending, error } = await db().from('leave_requests').select('id, user_id, type, start_date, end_date, half_day, days, note, created_at').eq('status', 'pending');
  if (error) throw error;
  const waiting = (pending ?? []).filter((row) => dayInPoland(String(row.created_at)) === sentOn);
  let reminders = 0;
  for (const row of waiting) {
    const owner = byId.get(String(row.user_id));
    if (!owner) continue;
    const deciders = { type: String(row.type), tripApprovers: trips };
    const approvers = approversOf(owner.id, settings.get(owner.id), people, deciders);
    await notify(baseUrl, { ...requestWaiting(facts(row), owner, approvers, mailedApprovers(approvers, settings.get(owner.id), deciders)), subject: `leave:${String(row.id)}` });
    reminders++;
  }

  // K8/K9: contracts that wait at a step (9.12.2026); only where Contracts is switched on.
  if (isAvailable('contracts', process.env.VITE_HUB_MODULES)) reminders += await remindContracts(baseUrl, today).catch((error) => (logError('daily.contracts', error), 0));

  // K11: the morning plan of the Logistics department (30.12.2026).
  if (isAvailable('contracts', process.env.VITE_HUB_MODULES)) reminders += await remindLogistics(baseUrl, today).catch((error) => (logError('daily.logistics', error), 0));

  // R5: complaints not closed where nothing happens or the answer to the client is late (30.12.2026).
  if (isAvailable('complaints', process.env.VITE_HUB_MODULES)) reminders += await remindComplaints(baseUrl, today).catch((error) => (logError('daily.complaints', error), 0));

  // New EU and Polish law and changes of the EU novel food catalogue (regulatory.ts, 30.12.2026).
  reminders += await sendRegulatoryNews(baseUrl).catch((error) => (logError('daily.regulatory', error), 0));

  // Recruitment (30.12.2026): what the team did since the last working day, and candidates who wait for someone.
  if (isAvailable('recruitment', process.env.VITE_HUB_MODULES)) reminders += await remindRecruitment(baseUrl, today, dayStart(workingDaysBefore(today, 1)), dayStart(today)).catch((error) => (logError('daily.recruitmentNotices', error), 0));

  // Late tasks in the onboarding of new people (onboarding.ts, 27.12.2026).
  reminders += await remindOnboarding(baseUrl, today).catch((error) => (logError('daily.onboarding', error), 0));

  // Documents of employees that are missing or end (employeeFiles.ts, 29.12.2026).
  reminders += await remindEmployeeFiles(baseUrl, today).catch((error) => (logError('daily.employeeFiles', error), 0));

  // L10: approved leave starting on the next working day, one notification per manager.
  const next = nextWorkingDay(today);
  const { data: starting, error: startError } = await db()
    .from('leave_requests')
    .select('user_id, type, start_date, end_date, half_day')
    .eq('status', 'approved')
    .gt('start_date', today)
    .lte('start_date', next);
  if (startError) throw startError;
  const byManager = new Map<string, { name: string; range: string }[]>();
  for (const row of starting ?? []) {
    if (isWorkingType(row.type)) continue; // remote work: the person is not away (9.12.2026)
    const managerId = settings.get(String(row.user_id))?.managerId;
    const person = byId.get(String(row.user_id));
    if (!managerId || !person || !byId.has(managerId)) continue;
    byManager.set(managerId, [...(byManager.get(managerId) ?? []), { name: person.name, range: formatRange(String(row.start_date), String(row.end_date), Boolean(row.half_day)) }]);
  }
  for (const [managerId, away] of byManager) {
    const notice = teamAwayNext(byId.get(managerId)!, away, next);
    if (notice) await notify(baseUrl, notice);
  }
  return { reminders, teamAway: byManager.size, contestsEnded, calendar, digests, salesReports: await salesReports, recruitmentDeleted, mailboxWarnings: mailboxWarned };
}
