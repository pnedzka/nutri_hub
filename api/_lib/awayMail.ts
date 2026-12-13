// Out-of-office replies in the company mail (shared/awayMail.ts, README "Leave"). The mail is on dhosting: its API
// (https://dhosting.pl/pomoc/dokumentacja/api-ustawienie-autorespondera/) sets a mailbox's autoresponder with the dates
// it is active, so the mail server switches it on and off by itself. One reply per mailbox: the reply shows the
// earliest approved leave that has not ended (awayTarget); reconcileAwayMail() brings the mailbox in line after every
// change (approval, cancellation) and every morning (/api/daily).
//
// Settings (Vercel, Production only: the API account can also delete mailboxes): DHOSTING_API_USER (api_…),
// DHOSTING_API_PASSWORD, optionally DHOSTING_API_URL (https://api.dhosting.pl) and MAILBOX_DOMAINS (nutripartners.co).
// Outside production (VERCEL_ENV) nothing is sent: dev accounts are real mailboxes too.
// The password is never logged; errors go to Sentry with the HTTP status only.

import { AWAY_SUBJECT, awayTarget, type AwayState } from '../../shared/awayMail.js';
import { centralDb } from './central.js';
import { logError } from './monitoring.js';
import { todayInPoland } from './leave.js';
import { db } from './supabase.js';

const env = (name: string) => process.env[name]?.trim() || undefined;

export interface DhostingConfig {
  url: string;
  user: string;
  password: string;
}

/** The API account, or null: not set, or not production. */
export function dhostingConfig(vars: Record<string, string | undefined> = process.env): DhostingConfig | null {
  const user = vars.DHOSTING_API_USER?.trim();
  const password = vars.DHOSTING_API_PASSWORD?.trim();
  if (!user || !password || vars.VERCEL_ENV !== 'production') return null;
  return { url: (vars.DHOSTING_API_URL?.trim() || 'https://api.dhosting.pl').replace(/\/+$/, ''), user, password };
}

/** The out-of-office reply can be set here (shown in the form). */
export const awayMailConfigured = () => dhostingConfig() !== null;

const domains = () => (env('MAILBOX_DOMAINS') ?? 'nutripartners.co').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);

/** A company mailbox (the login address is the company e-mail); others are not on dhosting. */
export const isCompanyMailbox = (email: string) => domains().includes(email.toLowerCase().split('@')[1] ?? '');

export type AutoresponderBody =
  | { MailboxName: string; Status: false }
  | { MailboxName: string; Status: true; Subject: string; Content: string; DateFrom: string; DateTo: string };

/** The body for the API: on from the first day 00:00 to the last day 23:59, or off. */
export function autoresponderBody(mailbox: string, reply: { start: string; end: string; message: string } | null): AutoresponderBody {
  if (!reply) return { MailboxName: mailbox, Status: false };
  return { MailboxName: mailbox, Status: true, Subject: AWAY_SUBJECT, Content: reply.message, DateFrom: `${reply.start} 00:00`, DateTo: `${reply.end} 23:59` };
}

/** Sets (or switches off) a mailbox's autoresponder. Throws with the HTTP status on failure. */
export async function setAutoresponder(config: DhostingConfig, body: AutoresponderBody, fetcher: typeof fetch = fetch): Promise<void> {
  const response = await fetcher(`${config.url}/email/setAutoresponder`, {
    method: 'PUT',
    headers: {
      authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`).toString('base64')}`,
      accept: 'application/json',
      'content-type': 'application/json',
      'accept-language': 'pl',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`dhosting setAutoresponder: HTTP ${response.status}`);
}

const AWAY_COLUMNS = 'id, user_id, start_date, end_date, status, created_at, auto_reply, auto_reply_text, auto_reply_state';

interface AwayRow {
  id: string;
  start: string;
  end: string;
  createdAt: string;
  status: string;
  message: string;
  state: AwayState | null;
}

const toAway = (row: Record<string, unknown>): AwayRow => ({
  id: String(row.id),
  start: String(row.start_date),
  end: String(row.end_date),
  createdAt: String(row.created_at),
  status: String(row.status),
  message: String(row.auto_reply_text ?? ''),
  state: (row.auto_reply_state as AwayState | null) ?? null,
});

/** What reconcile has to do for one person: pure, tested in awayMail.test.ts. */
export function awayPlan(rows: readonly AwayRow[], today: string): { set: AwayRow | null; switchOff: boolean; markOff: string[] } {
  const target = awayTarget(rows.filter((r) => r.status === 'approved'), today);
  const wasSet = rows.filter((r) => r.state === 'set' && r.id !== target?.id);
  // Cancelled before it ended: the reply in the mailbox must go. Ended by itself: the mail server already stopped it.
  const stillShown = wasSet.some((r) => r.status !== 'approved' && r.end >= today);
  return {
    set: target && target.state !== 'set' ? target : null,
    switchOff: !target && stillShown,
    markOff: wasSet.map((r) => r.id),
  };
}

const saveState = async (ids: string[], state: AwayState, error: string | null = null) => {
  if (!ids.length) return;
  const { error: dbError } = await db().from('leave_requests').update({ auto_reply_state: state, auto_reply_error: error }).in('id', ids);
  if (dbError) throw dbError;
};

/**
 * Brings the mailbox of each person in line with their approved leave. Never throws: a failure is saved on the
 * request (auto_reply_state 'failed', tried again the next morning) and logged.
 */
export async function reconcileAwayMail(people: { id: string; email: string }[]): Promise<{ set: number; off: number; failed: number }> {
  const result = { set: 0, off: 0, failed: 0 };
  const config = dhostingConfig();
  if (!config || !people.length) return result;
  const today = todayInPoland();
  const { data, error } = await db().from('leave_requests').select(AWAY_COLUMNS).in('user_id', people.map((p) => p.id)).eq('auto_reply', true).or(`end_date.gte.${today},auto_reply_state.eq.set`);
  if (error) {
    logError('awayMail.reconcile', error);
    return result;
  }
  for (const person of people) {
    if (!isCompanyMailbox(person.email)) continue;
    const plan = awayPlan((data ?? []).filter((row) => String(row.user_id) === person.id).map(toAway), today);
    try {
      if (plan.set) {
        try {
          await setAutoresponder(config, autoresponderBody(person.email, plan.set));
          await saveState([plan.set.id], 'set');
          result.set++;
        } catch (e) {
          logError('awayMail.set', e);
          await saveState([plan.set.id], 'failed', e instanceof Error ? e.message.slice(0, 200) : 'error');
          result.failed++;
          continue;
        }
      } else if (plan.switchOff) {
        await setAutoresponder(config, autoresponderBody(person.email, null));
        result.off++;
      }
      await saveState(plan.markOff, 'off');
    } catch (e) {
      logError('awayMail.off', e);
      result.failed++;
    }
  }
  return result;
}

/** Every morning: people with an out-of-office reply that is due or still shown (also repairs a failed call). */
export async function reconcileAllAwayMail(): Promise<number> {
  if (!dhostingConfig()) return 0;
  const today = todayInPoland();
  const { data, error } = await db().from('leave_requests').select('user_id').eq('auto_reply', true).or(`end_date.gte.${today},auto_reply_state.eq.set`);
  if (error) throw error;
  const ids = [...new Set((data ?? []).map((r) => String(r.user_id)))];
  if (!ids.length) return 0;
  const { data: profiles, error: profileError } = await db().from('profiles').select('id, email').in('id', ids);
  if (profileError) throw profileError;
  const { set, off } = await reconcileAwayMail((profiles ?? []).map((p) => ({ id: String(p.id), email: String(p.email ?? '') })));
  return set + off;
}

// --- forwarding (13.12.2026, owner's decision: a copy through n8n, no passwords) ------------------------------------
// The approved leave with a colleague goes to nutri-central-db (core.leave_mail_forwards, db/central/
// leave_mail_forwards.sql); the n8n workflow of the person's mailbox sends the colleague a copy of each new e-mail
// during the leave. Only for mailboxes connected to the knowledge base. Only production writes: the central database
// is shared by dev and production.

export const writesForwards = (vars: Record<string, string | undefined> = process.env) =>
  vars.VERCEL_ENV === 'production' && Boolean(vars.CENTRAL_DB_URL?.trim() && vars.CENTRAL_DB_SECRET_KEY?.trim());

export interface ForwardRow {
  request_id: string;
  owner_name: string;
  delegate_email: string;
  delegate_name: string;
  start_date: string;
  end_date: string;
}

/** The forwards of one person: approved leave with a colleague that has not ended. Pure (awayMail.test.ts). */
export function forwardRows(
  owner: { name: string },
  requests: readonly { id: string; status: string; start: string; end: string; delegateId: string | null }[],
  people: ReadonlyMap<string, { name: string; email: string }>,
  today: string,
): ForwardRow[] {
  return requests
    .filter((r) => r.status === 'approved' && r.delegateId && r.end >= today && people.get(r.delegateId)?.email)
    .map((r) => {
      const d = people.get(r.delegateId!)!;
      return { request_id: r.id, owner_name: owner.name, delegate_email: d.email, delegate_name: d.name, start_date: r.start, end_date: r.end };
    });
}

/**
 * Writes the forwards of these people to the central database. Never throws (logged). Returns, by person, whether
 * their mailbox is connected to the knowledge base (only then copies go out).
 */
export async function syncForwards(owners: { id: string; email: string; name: string }[]): Promise<Map<string, boolean>> {
  const connected = new Map<string, boolean>();
  if (!writesForwards() || !owners.length) return connected;
  const today = todayInPoland();
  try {
    const { data, error } = await db()
      .from('leave_requests')
      .select('id, user_id, status, start_date, end_date, delegate_id')
      .in('user_id', owners.map((o) => o.id))
      .not('delegate_id', 'is', null)
      .gte('end_date', today);
    if (error) throw error;
    const ids = [...new Set((data ?? []).map((r) => String(r.delegate_id)))];
    const { data: delegates, error: peopleError } = ids.length
      ? await db().from('profiles').select('id, email, full_name').in('id', ids).is('deactivated_at', null)
      : { data: [], error: null };
    if (peopleError) throw peopleError;
    const people = new Map((delegates ?? []).map((p) => [String(p.id), { email: String(p.email ?? ''), name: (p.full_name as string | null)?.trim() || String(p.email ?? '') }]));
    for (const owner of owners) {
      if (!isCompanyMailbox(owner.email)) continue;
      const requests = (data ?? [])
        .filter((r) => String(r.user_id) === owner.id)
        .map((r) => ({ id: String(r.id), status: String(r.status), start: String(r.start_date), end: String(r.end_date), delegateId: (r.delegate_id as string | null) ?? null }));
      const rows = forwardRows(owner, requests, people, today);
      const { data: result, error: rpcError } = await centralDb().schema('mailbox_api').rpc('leave_forwards_replace', { p_mailbox: owner.email, p_rows: rows });
      if (rpcError) throw rpcError;
      connected.set(owner.id, Boolean((result as { connected?: boolean } | null)?.connected));
    }
  } catch (e) {
    logError('awayMail.forwards', e);
  }
  return connected;
}

/** Every morning: everyone with a colleague chosen for leave that has not ended or ended in the last week. */
export async function syncAllForwards(): Promise<number> {
  if (!writesForwards()) return 0;
  const weekAgo = new Date(Date.now() - 8 * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await db().from('leave_requests').select('user_id').not('delegate_id', 'is', null).gte('end_date', weekAgo);
  if (error) throw error;
  const ids = [...new Set((data ?? []).map((r) => String(r.user_id)))];
  if (!ids.length) return 0;
  const { data: profiles, error: profileError } = await db().from('profiles').select('id, email, full_name').in('id', ids);
  if (profileError) throw profileError;
  const synced = await syncForwards((profiles ?? []).map((p) => ({ id: String(p.id), email: String(p.email ?? ''), name: (p.full_name as string | null)?.trim() || String(p.email ?? '') })));
  return synced.size;
}
