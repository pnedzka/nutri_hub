//   POST /api/sso   body { app } → { tokenHash }
//   GET  /api/health (rewritten to GET /api/sso) → { ok, checks }: for the uptime monitor, see GET below
//   GET  /api/daily (rewritten to GET /api/sso?job=daily) → { reminders, teamAway }: Vercel Cron, api/_lib/daily.ts
//   GET  /api/news-publish (rewritten to GET /api/sso?job=news-publish) → { published }: Vercel Cron, scheduled News posts
//   GET  /api/microsoft-licenses (rewritten to GET /api/sso?job=microsoft-licenses) → { licenses }: Vercel Cron, bought Microsoft 365 licences, every hour 9:00-17:00
//   GET  /api/complaint-mails (rewritten to GET /api/sso?job=complaint-mails) → ComplaintMailsResult: Vercel Cron,
//        e-mails about complaints go to their cards, every 15 minutes (api/_lib/complaintMails.ts)
//   POST /api/recruitment-fetch (rewritten to POST /api/sso?job=recruitment) → FetchResult: n8n every 2 hours on
//        working days reads join@ into Recruitment (api/_lib/recruitment.ts)
//   POST /api/bid-notices (rewritten to POST /api/sso?job=bid-notices) → BidNoticesResult: n8n after every Apex Bid
//        sync, the notifications of the BID BUY board (api/_lib/bidNotices.ts)
//
// One sign-in for all our apps. The hub (signed in) asks for a one-time Supabase token for an app the person may
// use and passes it to the app in the address (#sso=…, see src/lib/sso.ts); the app turns it into its own session
// with verifyOtp (type magiclink). generateLink sends no e-mail.

import { APP_NAMES, canUse, isAppId, isAvailable, type AppId } from '../shared/access.js';
import { requireUser } from './_lib/auth.js';
import { appUrl, HttpError, handle, json, readJson } from './_lib/http.js';
import { checkCron, runDaily } from './_lib/daily.js';
import { checkFetchSecret, fetchApplications } from './_lib/recruitment.js';
import { checkBidSecret, runBidNotices } from './_lib/bidNotices.js';
import { readComplaintMails } from './_lib/complaintMails.js';
import { runAiCosts } from './_lib/aiCosts.js';
import { publishDue } from './_lib/news.js';
import { giveBoughtLicenses, isLicenseTime } from './_lib/microsoftLicenseRequests.js';
import { db } from './_lib/supabase.js';
import { logError } from './_lib/monitoring.js';

const HUB_OWN: AppId[] = ['news', 'leave', 'leave-admin', 'purchase', 'contracts', 'contracts-admin', 'contracts-sign', 'contracts-for-others', 'contracts-packing', 'contracts-packing-sign', 'contracts-view', 'contracts-archive', 'contracts-archive-pdf', 'complaints', 'complaints-admin', 'create-users', 'edit-users', 'calendar-events', 'calendar-all', 'calendar-labels', 'door-codes-admin', 'client-handover', 'hubspot-accounts', 'phone-calls', 'contests', 'sales', 'commissions', 'recruitment', 'recruitment-admin', 'tool-invoices', 'onboarding', 'equipment', 'employee-files', 'downloads-admin', 'apex-chat'];

export function POST(request: Request): Promise<Response> {
  if (new URL(request.url).searchParams.get('job') === 'recruitment') {
    return handle(async () => {
      checkFetchSecret(request);
      return json(await fetchApplications(appUrl(request)));
    });
  }
  if (new URL(request.url).searchParams.get('job') === 'bid-notices') {
    return handle(async () => {
      checkBidSecret(request);
      return json(await runBidNotices(appUrl(request)));
    });
  }
  return handle(async () => {
    const profile = await requireUser(request);
    const body = await readJson<{ app?: unknown }>(request);
    // The old intranet has its own accounts; News, Leave and Purchase Manager are parts of the hub and need no token,
    // and "Create user accounts" is a permission in the hub, not an app.
    if (!isAppId(body.app) || HUB_OWN.includes(body.app)) throw new HttpError(400, 'Unknown app.');
    if (!isAvailable(body.app, process.env.VITE_HUB_MODULES)) throw new HttpError(404, `${APP_NAMES[body.app]} is not available.`);
    if (!canUse(profile, body.app)) throw new HttpError(403, `You don't have access to ${APP_NAMES[body.app]}. Ask your administrator.`);

    // The account's own address, not the copy in `profiles`, so the token can only sign in this account.
    const { data: found, error: findError } = await db().auth.admin.getUserById(profile.id);
    const email = found.user?.email;
    if (findError || !email) throw new HttpError(404, 'Your account was not found.');
    const { data, error } = await db().auth.admin.generateLink({ type: 'magiclink', email });
    const tokenHash = data.properties?.hashed_token;
    if (error || !tokenHash) {
      logError('sso.generateLink', error);
      throw new HttpError(500, `Could not sign you in to ${APP_NAMES[body.app]}. Try again.`);
    }
    return json({ tokenHash });
  });
}

// GET /api/health. Lives in this file because the Hobby plan allows 12 functions (vercel.json rewrites the address).
// An uptime monitor calls it every few minutes and alerts when it is not 200: the hub's server must reach Supabase
// with its own key (a wrong SUPABASE_SECRET_KEY broke /sso, Users, News and Leave on 20.10.2026), and e-mails need
// the Resend key. Answers only ok/failed per check, no details. `?test=sentry` (not in production) sends a test error.
export function GET(request: Request): Promise<Response> {
  return handle(async () => {
    // GET /api/daily (rewritten here): the daily reminders, run by Vercel Cron (api/_lib/daily.ts).
    if (new URL(request.url).searchParams.get('job') === 'daily') {
      checkCron(request);
      return json(await runDaily(appUrl(request)));
    }
    // GET /api/ai-costs-sync (rewritten here): AI costs asks its sources and sends alerts, hourly (Vercel Cron).
    if (new URL(request.url).searchParams.get('job') === 'ai-costs') {
      checkCron(request);
      return json(await runAiCosts(appUrl(request)));
    }
    // GET /api/complaint-mails (rewritten here): e-mails with the number of a complaint go to its card, every 15 minutes.
    if (new URL(request.url).searchParams.get('job') === 'complaint-mails') {
      checkCron(request);
      return json(await readComplaintMails(appUrl(request)));
    }
    // GET /api/news-publish (rewritten here): publishes News posts whose time has come, every 5 minutes (Vercel Cron).
    if (new URL(request.url).searchParams.get('job') === 'news-publish') {
      checkCron(request);
      const published = isAvailable('news', process.env.VITE_HUB_MODULES) ? await publishDue(request) : 0;
      return json({ published });
    }
    // GET /api/microsoft-licenses (rewritten here): gives bought Microsoft 365 licences to people who wait for one, every
    // hour from 9:00 to 17:00 in Poland. Vercel Cron counts in UTC, so it calls from 7:00 to 16:00 and the hour is checked here.
    if (new URL(request.url).searchParams.get('job') === 'microsoft-licenses') {
      checkCron(request);
      return json({ licenses: isLicenseTime() ? await giveBoughtLicenses(request, appUrl(request)) : 0 });
    }
    if (new URL(request.url).searchParams.get('test') === 'sentry' && process.env.VERCEL_ENV !== 'production') {
      logError('health.test', new Error('Test error from /api/health (Sentry set-up check)'));
      return json({ ok: true, test: 'sent' });
    }
    const checks: Record<string, 'ok' | 'failed'> = {};
    const run = async (name: string, check: () => Promise<unknown>) => {
      try {
        await check();
        checks[name] = 'ok';
      } catch (error) {
        checks[name] = 'failed';
        logError(`health.${name}`, error);
      }
    };
    await Promise.all([
      run('auth', async () => {
        const { error } = await db().auth.admin.listUsers({ page: 1, perPage: 1 });
        if (error) throw error;
      }),
      run('database', async () => {
        const { error } = await db().from('profiles').select('id').limit(1);
        if (error) throw error;
      }),
      run('mail', async () => {
        if (!process.env.RESEND_API_KEY?.trim()) throw new Error('RESEND_API_KEY is missing');
      }),
    ]);
    const ok = Object.values(checks).every((c) => c === 'ok');
    return json({ ok, checks }, ok ? 200 : 503);
  });
}
