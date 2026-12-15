// Notifications of the BID BUY board (B1–B8, shared/bidNotices.ts). POST /api/bid-notices (rewritten to
// POST /api/sso?job=bid-notices) is called by n8n after every Apex Bid sync and every run of the cards, with
// "Authorization: Bearer $BID_NOTICES_SECRET" (or CRON_SECRET). One run:
//   1. purchase_api.bid_board_news(): new events since the last run (each goes once) → a bell per event, and once an
//      hour one e-mail with the new cards and offers;
//   2. from 8:00 on working days the morning review (once a day), on Mondays the weekly summary for administrators.
// Only production rings: dev and production share nutri-central-db, so a dev run would take the events away.
// B7 (someone else moved a card) is sent where the move is saved (notifyBoardChange, api/_lib/purchase.ts).

import {
  bellNotices,
  changeBell,
  DIGEST_HOUR,
  hourlyMail,
  morningMail,
  polishClock,
  weeklyMail,
  type BoardEvent,
  type BoardMail,
  type MorningDigest,
  type WeekStats,
} from '../../shared/bidNotices.js';
import type { BidStage } from '../../shared/bidBoard.js';
import { isWorkingDay, parseDate } from '../../shared/leave.js';
import { renderApexMail } from './apexMail.js';
import { centralDb } from './central.js';
import { HttpError } from './http.js';
import { logError } from './monitoring.js';
import { notify, type Recipient } from './notifications.js';
import { sendPrepared } from './notify.js';
import { appPeople } from './people.js';

/** Only n8n (or someone with the secret) may start a run. */
export function checkBidSecret(request: Request): void {
  const secrets = [process.env.BID_NOTICES_SECRET?.trim(), process.env.CRON_SECRET?.trim()].filter((s): s is string => Boolean(s));
  const given = request.headers.get('authorization');
  if (!secrets.some((s) => given === `Bearer ${s}`)) throw new HttpError(401, 'Not allowed.');
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await centralDb().schema('purchase_api').rpc(fn, args);
  if (error) {
    logError(`bidNotices.${fn}`, new Error(`purchase_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
    throw new HttpError(503, 'The central database did not answer.');
  }
  return data as T;
}

/** The owners of the queue: Purchase Manager without being an administrator; administrators when nobody else has it. */
export async function boardOwners(): Promise<{ owners: Recipient[]; admins: Recipient[] }> {
  const people = await appPeople('purchase');
  const to = (p: { id: string; email: string; name: string }) => ({ id: p.id, email: p.email, name: p.name });
  const admins = people.filter((p) => p.isAdmin).map(to);
  const owners = people.filter((p) => !p.isAdmin).map(to);
  return { owners: owners.length ? owners : admins, admins };
}

function mailsFor(baseUrl: string, mail: BoardMail, to: Recipient[]) {
  return to
    .filter((r) => r.email)
    .map((r) => ({
      to: r.email,
      ...renderApexMail({
        module: mail.module,
        title: mail.title,
        name: r.name,
        lead: mail.lead,
        details: mail.details,
        button: { label: mail.button.label, url: `${baseUrl}${mail.button.path}` },
        links: mail.links.map((l) => ({ label: l.label, url: `${baseUrl}${l.path}` })),
        footer: mail.footer,
      }),
    }));
}

export interface BidNoticesResult {
  skipped?: string;
  bells: number;
  mailed: number;
  morning: boolean;
  weekly: boolean;
}

export async function runBidNotices(baseUrl: string, now = new Date()): Promise<BidNoticesResult> {
  if (process.env.VERCEL_ENV !== 'production') return { skipped: 'Only production sends board notifications.', bells: 0, mailed: 0, morning: false, weekly: false };
  const { owners, admins } = await boardOwners();
  const news = await rpc<{ bell: BoardEvent[]; mail: BoardEvent[] }>('bid_board_news', { p_mail_minutes: 55 });

  const bells = bellNotices(news.bell ?? []);
  for (const b of bells) await notify(baseUrl, { module: 'purchase', kind: b.kind, to: owners, title: b.title, body: b.body, link: b.link, subject: b.subject });

  let mailed = 0;
  const hourly = hourlyMail(news.mail ?? []);
  if (hourly) mailed += await sendPrepared(mailsFor(baseUrl, hourly, owners), 'purchase');

  const clock = polishClock(now);
  let morning = false;
  let weekly = false;
  if (clock.hour >= DIGEST_HOUR && isWorkingDay(parseDate(clock.day)!)) {
    const digest = await rpc<MorningDigest | null>('bid_board_digest', { p_kind: 'morning', p_day: clock.day }).catch((e) => (logError('bidNotices.morning', e), null));
    const mail = digest ? morningMail(digest, now.getTime()) : null;
    if (mail) {
      mailed += await sendPrepared(mailsFor(baseUrl, mail, owners), 'purchase');
      morning = true;
    }
  }
  if (clock.hour >= DIGEST_HOUR && clock.weekday === 1) {
    const stats = await rpc<WeekStats | null>('bid_board_digest', { p_kind: 'weekly', p_day: clock.day }).catch((e) => (logError('bidNotices.weekly', e), null));
    if (stats) {
      mailed += await sendPrepared(mailsFor(baseUrl, weeklyMail(stats), admins), 'purchase');
      weekly = true;
    }
  }
  return { bells: bells.length, mailed, morning, weekly };
}

/**
 * B7: a card was moved or got a note. The owners of the queue get a bell unless they did it themselves; when an owner
 * moves the card, the open to-dos about it (new card, overdue, maybe sold) are done.
 */
export async function notifyBoardChange(
  baseUrl: string,
  actor: { id: string; name: string | null; email: string },
  change: { ticket: string; product?: string | null; trader?: string | null; to?: BidStage | null; note?: string | null },
): Promise<void> {
  try {
    const { owners } = await boardOwners();
    const bell = changeBell({ ...change, actor: actor.name?.trim() || actor.email });
    await notify(baseUrl, { module: 'purchase', kind: bell.kind, to: owners, actorId: actor.id, title: bell.title, body: bell.body, link: bell.link, subject: bell.subject });
  } catch (error) {
    logError('bidNotices.change', error);
  }
}
