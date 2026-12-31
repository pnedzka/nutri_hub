//   GET  /api/leave?year=YYYY  → LeaveOverview (shared/leaveApi.ts)
//   POST  /api/leave           body NewLeaveRequest → { request }
//   PATCH /api/leave           body LeaveDecision → { request }
//
// A request of one's own waits for the manager or an administrator (pending), unless the person has "Leave without
// approval" (Leave → Employees, e.g. the CEO, 9.12.2026): then it is saved approved at once. An administrator entering leave for
// someone else saves it approved. Leave administration (leave-admin) entering leave for someone else makes a request
// that waits for the person's manager like their own (decision of 25.11.2026); only sick leave, a fact, is saved
// approved. The days are counted here, never taken from the browser.
//
// Decisions (PATCH): approve / reject a pending request, by the person's manager or an administrator; cancel the
// person's own pending request, or any pending or approved leave by an administrator; retry_reply sets a refused
// out-of-office reply once more. Every step notifies the people
// concerned (bell and e-mail, api/_lib/leaveNotices.ts).

import { AWAY_MESSAGE_MAX, awayAllowed, awayProblem } from '../../shared/awayMail.js';
import { ADMIN_ONLY, datesProblem, isLeaveType, LEAVE_TYPE_NAMES, limitProblem, overlaps, workingDays, type LeaveType } from '../../shared/leave.js';
import type { LeaveDecision, LeaveOverview, NewLeaveRequest } from '../../shared/leaveApi.js';
import { requireApp } from '../_lib/auth.js';
import { appUrl, handle, HttpError, json, readJson } from '../_lib/http.js';
import { calendarLeave, syncToCalendar } from '../_lib/googleCalendar.js';
import { awayMailConfigured, reconcileAwayMail, syncForwards } from '../_lib/awayMail.js';
import { allSettings, approvedOnEntry, approversOf, balances, canDecide, mailedApprovers, managesLeave, noApprovalPeople, REQUEST_COLUMNS, todayInPoland, toRequestView, tripApprovers } from '../_lib/leave.js';
import { appPeople, toPerson, type PersonRow } from '../_lib/people.js';
import { delegateChosen, enteredRequestDecided, forLeaveAdministration, leaveCancelled, leaveEntered, leaveSelfApproved, requestDecided, requestSubmitted, requestWithdrawn, type LeaveFacts } from '../_lib/leaveNotices.js';
import { notify, resolveTodos } from '../_lib/notifications.js';
import { db } from '../_lib/supabase.js';

export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireApp(request, 'leave');
    const today = todayInPoland();
    const asked = Number(new URL(request.url).searchParams.get('year'));
    const year = Number.isInteger(asked) && asked >= 2020 && asked <= 2100 ? asked : Number(today.slice(0, 4));

    const [people, settings, trips, noApproval] = await Promise.all([appPeople('leave'), allSettings(), tripApprovers(), noApprovalPeople()]);
    const byId = new Map(people.map((p) => [p.id, p]));

    const [{ data: mine, error: mineError }, { data: pending, error: pendingError }] = await Promise.all([
      db()
        .from('leave_requests')
        .select(REQUEST_COLUMNS)
        .eq('user_id', viewer.id)
        .gte('start_date', `${year}-01-01`)
        .lte('start_date', `${year}-12-31`)
        .order('start_date', { ascending: false }),
      db().from('leave_requests').select(REQUEST_COLUMNS).eq('status', 'pending').order('start_date'),
    ]);
    if (mineError) throw mineError;
    if (pendingError) throw pendingError;

    const toDecide = (pending ?? []).filter((row) => canDecide(viewer, settings.get(String(row.user_id)), { type: String(row.type), tripApprovers: trips }));
    const balanceYears = new Map<number, string[]>();
    for (const row of toDecide) {
      const y = Number(String(row.start_date).slice(0, 4));
      balanceYears.set(y, [...new Set([...(balanceYears.get(y) ?? []), String(row.user_id)])]);
    }
    const own = await balances([viewer.id], year, settings);
    const others = new Map<string, Awaited<ReturnType<typeof balances>>>();
    for (const [y, ids] of balanceYears) others.set(String(y), await balances(ids, y, settings));

    const overview: LeaveOverview = {
      year,
      today,
      balance: own.get(viewer.id)!,
      requests: (mine ?? []).map((row) => toRequestView(row, byId)),
      approvals: toDecide.map((row) => ({
        request: toRequestView(row, byId),
        balance: others.get(String(row.start_date).slice(0, 4))!.get(String(row.user_id))!,
      })),
      isApprover: viewer.isAdmin || trips.has(viewer.id) || [...settings.values()].some((s) => s.managerId === viewer.id),
      managesLeave: managesLeave(viewer),
      noApproval: noApproval.has(viewer.id),
      people: managesLeave(viewer) ? people.map(toPerson) : [],
      colleagues: people.map(toPerson),
      autoReplyAvailable: awayMailConfigured(),
    };
    return json(overview);
  });
}

export function POST(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireApp(request, 'leave');
    const body = await readJson<Partial<NewLeaveRequest>>(request);
    if (!isLeaveType(body.type)) throw new HttpError(400, 'Choose the type of leave.');
    const type = body.type;
    const start = String(body.start ?? '');
    const end = String(body.end ?? '');
    const halfDay = body.halfDay === true;
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null;

    const userId = typeof body.userId === 'string' && body.userId ? body.userId : viewer.id;
    const forSomeoneElse = userId !== viewer.id;
    // Out of office (shared/awayMail.ts): who takes over the e-mails and the automatic reply.
    const delegateId = typeof body.delegateId === 'string' && body.delegateId ? body.delegateId : null;
    const autoReply = body.autoReply === true;
    const autoReplyText = autoReply && typeof body.autoReplyText === 'string' ? body.autoReplyText.trim().slice(0, AWAY_MESSAGE_MAX + 1) : null;
    const awayIssue = awayProblem({ type, autoReply, message: autoReplyText, delegateId, ownerId: userId });
    if (awayIssue) throw new HttpError(400, awayIssue);
    if ((forSomeoneElse || ADMIN_ONLY.includes(type)) && !managesLeave(viewer)) {
      throw new HttpError(403, forSomeoneElse ? 'Only administrators and Leave administration can enter leave for someone else.' : `${LEAVE_TYPE_NAMES[type]} is entered by an administrator.`);
    }

    const problem = datesProblem({ start, end, halfDay });
    if (problem) throw new HttpError(400, problem);
    const days = workingDays(start, end, halfDay);

    const [people, settings, noApproval] = await Promise.all([appPeople('leave'), allSettings(), noApprovalPeople()]);
    const owner = people.find((p) => p.id === userId);
    if (!owner) throw new HttpError(404, 'This person has no access to Leave.');
    const delegate = delegateId ? people.find((p) => p.id === delegateId) : null;
    if (delegateId && !delegate) throw new HttpError(400, 'Choose a colleague who has an account.');

    const { data: active, error: activeError } = await db()
      .from('leave_requests')
      .select('start_date, end_date')
      .eq('user_id', userId)
      .in('status', ['pending', 'approved'])
      .lte('start_date', end)
      .gte('end_date', start);
    if (activeError) throw activeError;
    if ((active ?? []).some((r) => overlaps({ start, end }, { start: String(r.start_date), end: String(r.end_date) }))) {
      throw new HttpError(409, forSomeoneElse ? `${owner.name} already has leave on some of these days.` : 'You already have leave or a request on some of these days.');
    }

    const year = Number(start.slice(0, 4));
    const balance = (await balances([userId], year, settings)).get(userId)!;
    const limit = limitProblem(type, days, balance);
    if (limit) throw new HttpError(400, limit);

    // Saved approved: entered for someone else by an administrator, sick leave entered by Leave administration, or the
    // own request of someone with "Leave without approval" (approvedOnEntry).
    const approvedNow = approvedOnEntry({ forSomeoneElse, viewerIsAdmin: viewer.isAdmin, type, ownerNeedsNoApproval: noApproval.has(userId) });
    const now = new Date().toISOString();
    const { data: inserted, error } = await db()
      .from('leave_requests')
      .insert({
        user_id: userId,
        type,
        start_date: start,
        end_date: end,
        half_day: halfDay,
        days,
        note,
        delegate_id: awayAllowed(type) ? delegateId : null,
        auto_reply: awayAllowed(type) && autoReply,
        auto_reply_text: awayAllowed(type) && autoReply ? autoReplyText : null,
        status: approvedNow ? 'approved' : 'pending',
        created_by: viewer.id,
        ...(approvedNow ? { decided_by: viewer.id, decided_at: now } : {}),
      })
      .select(REQUEST_COLUMNS)
      .single();
    if (error) throw error;
    let row = inserted;

    // Notifications: README "Powiadomienia" (L1, L2, L8).
    const facts: LeaveFacts = { type, start, end, halfDay, days, note };
    const byId = new Map(people.map((p) => [p.id, p]));
    const notices = approvedNow && !forSomeoneElse
      ? leaveSelfApproved(facts, owner, managerOf(userId, settings, byId))
      : approvedNow
      ? leaveEntered(facts, owner, byId.get(viewer.id) ?? { id: viewer.id, email: viewer.email, name: viewer.email }, managerOf(userId, settings, byId))
      : await (async () => {
          const deciders = { type, tripApprovers: await tripApprovers() };
          const approvers = approversOf(userId, settings.get(userId), people, deciders);
          return requestSubmitted(facts, owner, approvers, mailedApprovers(approvers, settings.get(userId), deciders));
        })();
    // Leave administration (HR) hears about sick leave and leave saved without approval (U2, 9.12.2026).
    const actorRow = byId.get(viewer.id) ?? { id: viewer.id, email: viewer.email, name: viewer.email };
    const hrEvent = approvedNow && !forSomeoneElse ? 'self_approved' : approvedNow && type === 'sick' ? 'sick' : null;
    if (hrEvent) notices.push(...forLeaveAdministration(facts, hrEvent, owner, actorRow, leaveAdministration(people)));
    // Forwarding (n8n, nutri-central-db) first, so the colleague's e-mail says whether copies will come.
    const forwarding = approvedNow && row.delegate_id ? await syncForwards([owner]) : new Map<string, boolean>();
    if (approvedNow && delegate) notices.push(...delegateChosen(facts, owner, delegate, viewer.id, { autoReply, forwarding: forwarding.get(owner.id) === true }));
    for (const notice of notices) await notify(appUrl(request), { ...notice, subject: `leave:${row.id}` });
    // Approved right away: into the shared Google Calendar (api/_lib/googleCalendar.ts) and the out-of-office reply.
    if (row.status === 'approved') {
      await syncToCalendar([calendarLeave(row, owner.name, delegate?.name ?? null)], appUrl(request));
      if (row.auto_reply) await reconcileAwayMail([owner], appUrl(request));
    }

    if (row.auto_reply && row.status === 'approved') {
      const { data: fresh } = await db().from('leave_requests').select(REQUEST_COLUMNS).eq('id', row.id).maybeSingle();
      if (fresh) row = fresh;
    }
    return json({ request: toRequestView(row, new Map(people.map((p) => [p.id, p]))) }, 201);
  });
}

const ACTIONS = ['approve', 'reject', 'cancel', 'retry_reply'] as const;


/** Leave administration (leave-admin given explicitly, not the administrators): the HR side (U2, 9.12.2026). */
const leaveAdministration = (people: PersonRow[]) => people.filter((p) => p.apps.includes('leave-admin'));

/** The person's manager, if they have one with access to Leave. */
function managerOf(userId: string, settings: Map<string, { managerId: string | null }>, byId: Map<string, PersonRow>): PersonRow | null {
  const id = settings.get(userId)?.managerId;
  return (id && byId.get(id)) || null;
}

/** "Try again" at a request whose out-of-office reply was refused: the person themselves or Leave administration. */
async function retryReply(request: Request, viewer: Awaited<ReturnType<typeof requireApp>>, row: Record<string, unknown>): Promise<Response> {
  const ownerId = String(row.user_id);
  if (ownerId !== viewer.id && !managesLeave(viewer)) throw new HttpError(403, 'You cannot change this out-of-office reply.');
  if (row.status !== 'approved' || !row.auto_reply || String(row.end_date) < todayInPoland()) throw new HttpError(409, 'This leave has no out-of-office reply to set.');
  if (!awayMailConfigured()) throw new HttpError(400, 'Out-of-office replies are set only in the production Intranet.');
  const byId = new Map((await appPeople('leave')).map((p) => [p.id, p]));
  const owner = byId.get(ownerId);
  if (!owner) throw new HttpError(404, 'This person has no access to Leave.');
  await reconcileAwayMail([owner], appUrl(request));
  const { data: fresh, error } = await db().from('leave_requests').select(REQUEST_COLUMNS).eq('id', String(row.id)).single();
  if (error) throw error;
  return json({ request: toRequestView(fresh, byId) });
}

export function PATCH(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireApp(request, 'leave');
    const body = await readJson<Partial<LeaveDecision>>(request);
    const action = ACTIONS.find((a) => a === body.action);
    if (!action || typeof body.id !== 'string') throw new HttpError(400, 'Invalid request.');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null;

    const { data: row, error } = await db().from('leave_requests').select(REQUEST_COLUMNS).eq('id', body.id).maybeSingle();
    if (error) throw error;
    if (!row) throw new HttpError(404, 'This request no longer exists.');
    const ownerId = String(row.user_id);
    if (action === 'retry_reply') return retryReply(request, viewer, row);
    const [settings, trips] = await Promise.all([allSettings(), tripApprovers()]);
    const deciders = { type: String(row.type), tripApprovers: trips };

    let status: 'approved' | 'rejected' | 'cancelled';
    if (action === 'cancel') {
      const own = ownerId === viewer.id && row.status === 'pending';
      const byAdmin = managesLeave(viewer) && (row.status === 'pending' || row.status === 'approved');
      if (!own && !byAdmin) {
        throw new HttpError(403, row.status === 'pending' ? 'You cannot cancel this request.' : 'Only pending requests can be cancelled. Ask an administrator.');
      }
      status = 'cancelled';
    } else {
      if (!canDecide(viewer, settings.get(ownerId), deciders)) throw new HttpError(403, "Only the person's manager or an administrator can decide.");
      if (row.status !== 'pending') throw new HttpError(409, 'This request has already been decided or cancelled.');
      status = action === 'approve' ? 'approved' : 'rejected';
    }

    // Only if nothing changed it meanwhile (two approvers at once).
    const { data: updated, error: updateError } = await db()
      .from('leave_requests')
      .update({ status, decided_by: viewer.id, decided_at: new Date().toISOString(), decision_note: note })
      .eq('id', body.id)
      .eq('status', String(row.status))
      .select(REQUEST_COLUMNS)
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) throw new HttpError(409, 'Someone else has just changed this request. Refresh the page.');

    // Notifications: README "Powiadomienia" (L3–L7).
    const people = await appPeople('leave');
    const byId = new Map(people.map((p) => [p.id, p]));
    const owner = byId.get(ownerId);
    const actor = byId.get(viewer.id) ?? { id: viewer.id, email: viewer.email, name: viewer.email, isAdmin: viewer.isAdmin, apps: viewer.apps };
    if (owner) {
      const facts: LeaveFacts = {
        type: row.type as LeaveType,
        start: String(row.start_date),
        end: String(row.end_date),
        halfDay: Boolean(row.half_day),
        days: Number(row.days),
        note: (row.note as string | null) ?? null,
      };
      const approvers = approversOf(ownerId, settings.get(ownerId), people, deciders);
      const notices =
        status === 'cancelled'
          ? ownerId === viewer.id
            ? requestWithdrawn(facts, owner, approvers, mailedApprovers(approvers, settings.get(ownerId), deciders))
            : leaveCancelled(facts, row.status === 'approved', owner, actor, managerOf(ownerId, settings, byId), note)
          : requestDecided(facts, status, owner, actor, approvers.filter((p) => p.id !== viewer.id), note);
      const enteredBy = row.created_by && String(row.created_by) !== ownerId ? byId.get(String(row.created_by)) ?? null : null;
      if (status !== 'cancelled') notices.push(...enteredRequestDecided(facts, status, owner, actor, enteredBy));
      // L13: the colleague who takes over the e-mails hears when the leave is approved, and when approved leave is cancelled.
      const delegate = row.delegate_id ? byId.get(String(row.delegate_id)) : null;
      // Forwarding (n8n, nutri-central-db) first, so the colleague's e-mail says whether copies will come.
      const forwarding = row.delegate_id && status !== 'rejected' ? await syncForwards([owner]) : new Map<string, boolean>();
      if (delegate && (status === 'approved' || (status === 'cancelled' && row.status === 'approved'))) {
        notices.push(...delegateChosen(facts, owner, delegate, viewer.id, { autoReply: Boolean(row.auto_reply), forwarding: forwarding.get(owner.id) === true, cancelled: status === 'cancelled' }));
      }
      if (status === 'cancelled' && row.status === 'approved' && ownerId !== viewer.id) {
        notices.push(...forLeaveAdministration(facts, 'cancelled', owner, actor, leaveAdministration(people)));
      }
      // The approvers' to-do is done, whoever decided ("Done by …", 9.12.2026).
      await resolveTodos(`leave:${String(row.id)}`, { name: actor.name });
      for (const notice of notices) await notify(appUrl(request), { ...notice, subject: `leave:${String(row.id)}` });
    }
    // Approved: into the shared Google Calendar; cancelled (also after approval): out of it. A rejected request was never there.
    const delegateName = updated.delegate_id ? people.find((p) => p.id === String(updated.delegate_id))?.name ?? null : null;
    if (status !== 'rejected') await syncToCalendar([calendarLeave(updated, owner?.name ?? 'Pracownik', delegateName)], appUrl(request));
    // The out-of-office reply follows the approved leave (api/_lib/awayMail.ts).
    let result = updated;
    if (owner && updated.auto_reply && status !== 'rejected') {
      await reconcileAwayMail([owner], appUrl(request));
      const { data: fresh } = await db().from('leave_requests').select(REQUEST_COLUMNS).eq('id', updated.id).maybeSingle();
      if (fresh) result = fresh;
    }

    return json({ request: toRequestView(result, byId) });
  });
}
