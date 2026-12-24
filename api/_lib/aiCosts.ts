// AI costs (/ai-costs, administrators only): what the company spends on AI, with budgets, a forecast and alerts.
// Served by api/admin/users.ts with ?resource=ai-costs; the hourly run by api/sso.ts (?job=ai-costs, Vercel Cron).
//
//   GET  ?resource=ai-costs                                       → AiCostsBoard (shared/aiCosts.ts)
//   POST ?resource=ai-costs { action: 'sync' }                    → AiCostsBoard, after asking the sources (every 15 minutes at most)
//   POST ?resource=ai-costs { action: 'budgets', budgets }        → AiCostsBoard
//   POST ?resource=ai-costs { action: 'area', source, ref, area } → AiCostsBoard (which area a Claude API key belongs to)
//   POST ?resource=ai-costs { action: 'tool', id, group }         → AiCostsBoard (whether a tool counts: 'ai', 'infra', null)
//
// Sources: the Claude Console (Usage and Cost Analytics API, ANTHROPIC_ADMIN_KEY), n8n's executions (N8N_API_URL and
// N8N_API_KEY), the Intranet's own calls (logAiCall) and Tool invoices. Everything is kept in the central database
// (core.ai_*, db/central/ai_costs.sql), shared by dev and production. Only production sends alerts.

import Anthropic from '@anthropic-ai/sdk';
import { waitUntil } from '@vercel/functions';
import { isAvailable } from '../../shared/access.js';
import {
  addDays,
  AiCostsError,
  alertsNow,
  API_AREAS,
  areaName,
  cleanBudgets,
  dayName,
  firstMonth,
  guessArea,
  isArea,
  usd,
  type AiCostsBoard,
  type AiCostsData,
  type AiSource,
  type AiSync,
  type AlertDraft,
  type IntranetFeature,
  type UsageRow,
} from '../../shared/aiCosts.js';
import { requireAdmin, type Profile } from './auth.js';
import { centralDb } from './central.js';
import { handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { aiCall, callsOfExecution, usesClaude, type AiCall } from './n8nUsage.js';
import { notify, type Recipient } from './notifications.js';
import { db } from './supabase.js';

export const isAiCostsRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'ai-costs';

const env = (name: string) => process.env[name]?.trim() || null;
const today = () => new Date().toISOString().slice(0, 10);

async function requireAiCosts(request: Request): Promise<Profile> {
  if (!isAvailable('ai-costs', process.env.VITE_HUB_MODULES)) throw new HttpError(404, 'AI costs are not available yet.');
  return requireAdmin(request);
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await centralDb().schema('mailbox_api').rpc(fn, args);
  if (!error) return data as T;
  logError(`aiCosts.${fn}`, new Error(`mailbox_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
  throw new HttpError(error.code?.startsWith('PGRST') ? 503 : 500, 'The central database did not answer. Try again in a moment.');
}

/** The data of the page: this month and the five before. */
export async function aiCostsData(now = today()): Promise<AiCostsData> {
  return call<AiCostsData>('ai_costs_data', { p_from: `${firstMonth(now)}-01` });
}

async function board(): Promise<AiCostsBoard> {
  return { ...(await aiCostsData()), today: today(), connected: { anthropic: Boolean(env('ANTHROPIC_ADMIN_KEY')), n8n: Boolean(env('N8N_API_URL') && env('N8N_API_KEY')) } };
}

// --- the Intranet's own calls ---------------------------------------------------------------------------------------

/** Notes a Claude call of the Intranet for AI costs, in the background. Never fails the work that made the call. */
export function logAiCall(feature: IntranetFeature, message: { id: string; model: string; usage: object }): void {
  if (!env('CENTRAL_DB_URL') || !env('CENTRAL_DB_SECRET_KEY')) return;
  const row = aiCall('intranet', feature, message.id, new Date().toISOString(), message.model, message.usage as Record<string, unknown>);
  waitUntil(call('ai_calls_save', { p_rows: [row] }).then(() => undefined, () => undefined)); // logged in call()
}

// --- Claude Console -------------------------------------------------------------------------------------------------

/** An error whose message can be shown on the page and kept in core.ai_sync. */
class SyncError extends Error {}

interface AnalyticsRow {
  starting_at: string;
  group: { model: string | null; api_key_id: string | null; actor: ({ type: string; name?: string | null } & Record<string, unknown>) | null };
  usage?: { uncached_input_tokens?: number; cache_creation?: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number }; cache_read_input_tokens?: number; output_tokens?: number; requests?: number | null };
  cost?: { amount: string };
}
interface Page<T> {
  data: T[];
  has_more?: boolean;
  next_page?: string | null;
  last_id?: string | null;
  data_refreshed_at?: string | null;
}

let console_: Anthropic | null = null;
const claudeConsole = () => (console_ ??= new Anthropic({ apiKey: env('ANTHROPIC_ADMIN_KEY')!, maxRetries: 2, timeout: 60_000 }));

const ANALYTICS_HEADERS = { 'anthropic-beta': 'analytics-usage-cost-2026-08-24', 'anthropic-version': '2026-10-21' };

/** Why the Console refused the key, from how the key starts. Never repeats any of the key: the message is shown and logged. */
export function refusedKey(status: number, key: string): string {
  if (!key.startsWith('sk-ant-')) return 'ANTHROPIC_ADMIN_KEY does not hold a Claude key: paste the whole key, without quotes or a name in front.';
  if (!key.startsWith('sk-ant-admin')) return 'ANTHROPIC_ADMIN_KEY holds an ordinary API key: an Admin key is needed (sk-ant-admin…). An individual Console account has to set up an organization first.';
  if (/\s/.test(key)) return 'ANTHROPIC_ADMIN_KEY has a space or a line break inside: paste the key again.';
  return status === 401 ? 'The Claude Console does not know this Admin key (401): it was not copied whole, or it was deleted.' : 'The Claude Console does not let this Admin key read costs (403).';
}

/** What a report is asked for. Goes to the SDK as an object: a repeated `group_by[]` in the path would lose all but the last one. */
export const reportQuery = (from: string, to: string, page: string | null) => ({
  starting_at: `${from}T00:00:00Z`,
  ending_at: `${to}T00:00:00Z`,
  time_bucket_width: '1d',
  order_by: 'time',
  order: 'asc',
  limit: 1000,
  group_by: ['model', 'api_key_id', 'actor'],
  ...(page ? { page } : {}),
});

/** All rows of one report. The installed SDK does not know these endpoints yet, so its generic GET is used. */
async function report(kind: 'usage' | 'cost', from: string, to: string): Promise<{ rows: AnalyticsRow[]; refreshedAt: string | null }> {
  const rows: AnalyticsRow[] = [];
  let page: string | null = null;
  let refreshedAt: string | null = null;
  do {
    const answer: Page<AnalyticsRow> = await claudeConsole().get(`/v1/organizations/analytics/${kind}`, { query: reportQuery(from, to, page), headers: ANALYTICS_HEADERS });
    rows.push(...answer.data);
    refreshedAt = answer.data_refreshed_at ?? refreshedAt;
    page = answer.has_more ? (answer.next_page ?? null) : null;
  } while (page);
  return { rows, refreshedAt };
}

type Actor = AnalyticsRow['group']['actor'];
const actorId = (actor: Actor) => (actor ? (Object.entries(actor).find(([key, value]) => key.endsWith('_id') && typeof value === 'string')?.[1] as string | undefined) : undefined);
/** What the usage is counted under: the API key, or who used it without one (code review signs in without a key). */
const refOf = (group: AnalyticsRow['group']) => group.api_key_id ?? actorId(group.actor) ?? group.actor?.type ?? 'none';

/** Usage and cost rows joined into one row per day, key and model. Costs come in cents. */
export function usageRows(usage: AnalyticsRow[], cost: AnalyticsRow[]): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  const row = (r: AnalyticsRow) => {
    const day = r.starting_at.slice(0, 10);
    const ref = refOf(r.group);
    const model = r.group.model ?? 'other';
    const key = `${day}|${ref}|${model}`;
    return rows.get(key) ?? rows.set(key, { day, ref, model, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, requests: 0, cost: 0 }).get(key)!;
  };
  for (const r of usage) {
    const into = row(r);
    into.input += r.usage?.uncached_input_tokens ?? 0;
    into.cacheWrite += (r.usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0) + (r.usage?.cache_creation?.ephemeral_5m_input_tokens ?? 0);
    into.cacheRead += r.usage?.cache_read_input_tokens ?? 0;
    into.output += r.usage?.output_tokens ?? 0;
    into.requests += r.usage?.requests ?? 0;
  }
  for (const r of cost) row(r).cost += Number(r.cost?.amount ?? 0) / 100;
  return [...rows.values()];
}

/** Names of the API keys (never the keys themselves). */
async function keyNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  let after: string | null = null;
  do {
    const answer: Page<{ id: string; name: string }> = await claudeConsole().get(`/v1/organizations/api_keys?limit=100${after ? `&after_id=${encodeURIComponent(after)}` : ''}`);
    for (const key of answer.data) names.set(key.id, key.name);
    after = answer.has_more ? (answer.last_id ?? null) : null;
  } while (after);
  return names;
}

/** The first day the Console has data for (its analytics start with 2026 and go back a year at most). */
const consoleStart = (now: string) => [addDays(now, -360), '2026-01-01'].sort().at(-1)!;

async function syncConsole(last: AiSync | undefined): Promise<string | null> {
  const now = today();
  // The last days again every time: the Console adds late usage and corrects costs. The first run takes everything.
  let from = last?.dataUntil ? addDays(last.dataUntil.slice(0, 10), -3) : consoleStart(now);
  const names = await keyNames();
  const sources = new Map<string, Omit<AiSource, 'manual'>>();
  let refreshedAt: string | null = null;
  while (from <= now) {
    const to = [addDays(from, 31), addDays(now, 1)].sort()[0];
    const [usage, cost] = [await report('usage', from, to), await report('cost', from, to)];
    for (const { group } of [...usage.rows, ...cost.rows]) {
      const ref = refOf(group);
      if (sources.has(ref)) continue;
      const name = (group.api_key_id && names.get(group.api_key_id)) || group.actor?.name?.trim() || (group.actor?.type === 'service_account_actor' ? 'Service account' : 'Without an API key');
      // Only the code review on GitHub signs in with a service account.
      sources.set(ref, { source: 'anthropic', ref, name, area: !group.api_key_id && group.actor?.type === 'service_account_actor' ? 'code-review' : guessArea(name) });
    }
    await call('ai_usage_save', { p_from: from, p_to: to, p_rows: usageRows(usage.rows, cost.rows) });
    refreshedAt = cost.refreshedAt ?? usage.refreshedAt;
    from = to;
  }
  if (sources.size) await call('ai_sources_save', { p_rows: [...sources.values()] });
  return refreshedAt ?? new Date(Date.now() - 4 * 3_600_000).toISOString();
}

// --- n8n ------------------------------------------------------------------------------------------------------------

async function n8n<T>(path: string): Promise<T | null> {
  const base = env('N8N_API_URL')!.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
  const response = await fetch(`${base}/api/v1${path}`, { headers: { 'x-n8n-api-key': env('N8N_API_KEY')!, accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new SyncError(response.status === 401 || response.status === 403 ? 'n8n refused the key (N8N_API_KEY).' : `n8n answered ${response.status}.`);
  return (await response.json()) as T;
}

interface N8nPage<T> {
  data: T[];
  nextCursor?: string | null;
}

/** Runs `work` on every item, a few at a time. */
async function each<T>(items: T[], parallel: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  }));
}

/** At most this many executions are read in one run; the rest waits for the next. */
const SCAN_LIMIT = { cron: 800, page: 150 };

async function syncN8n(last: AiSync | undefined, limit: number): Promise<string | null> {
  const started = new Date().toISOString();
  const workflows: { id: string; name: string }[] = [];
  let cursor: string | null = null;
  do {
    const page: N8nPage<{ id: string; name: string; nodes: unknown[] }> | null = await n8n(`/workflows?limit=100&excludePinnedData=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    workflows.push(...(page?.data ?? []).filter(usesClaude).map(({ id, name }) => ({ id, name })));
    cursor = page?.nextCursor ?? null;
  } while (cursor);
  if (workflows.length) await call('ai_sources_save', { p_rows: workflows.map((w) => ({ source: 'n8n', ref: w.id, name: w.name, area: 'automations' })) });

  // Until the first full pass every page is looked at; later a page with nothing new ends the search in a workflow.
  const caughtUp = Boolean(last?.dataUntil);
  const waiting: number[] = [];
  await each(workflows, 4, async ({ id }) => {
    let next: string | null = null;
    do {
      const page: N8nPage<{ id: string | number; status?: string; stoppedAt?: string | null }> | null = await n8n(`/executions?workflowId=${encodeURIComponent(id)}&limit=250${next ? `&cursor=${encodeURIComponent(next)}` : ''}`);
      const ids: number[] = (page?.data ?? []).filter((e) => e.stoppedAt && e.status !== 'running' && e.status !== 'waiting').map((e) => Number(e.id));
      const fresh: number[] = ids.length ? await call<number[]>('ai_unscanned', { p_ids: ids }) : [];
      waiting.push(...fresh);
      next = caughtUp && !fresh.length ? null : (page?.nextCursor ?? null);
    } while (next);
  });

  // First pass: newest first, so the page is useful at once. Later: oldest first, so nothing is left behind.
  waiting.sort((a, b) => (caughtUp ? a - b : b - a));
  const batch = waiting.slice(0, limit);
  let calls: AiCall[] = [];
  let scanned: number[] = [];
  const save = async () => {
    const args = { p_rows: calls, p_scanned: scanned };
    calls = [];
    scanned = [];
    if (args.p_scanned.length) await call('ai_calls_save', args);
  };
  await each(batch, 6, async (id) => {
    const execution = await n8n(`/executions/${id}?includeData=true`);
    if (execution) calls.push(...callsOfExecution(execution));
    scanned.push(id);
    if (scanned.length >= 50) await save();
  });
  await save();
  return batch.length === waiting.length ? started : null;
}

// --- one run --------------------------------------------------------------------------------------------------------

async function runSource(source: AiSync['source'], minutes: number, last: AiSync | undefined, work: (last: AiSync | undefined) => Promise<string | null>): Promise<void> {
  if (!(await call<boolean>('ai_sync_start', { p_source: source, p_minutes: minutes }))) return;
  let until: string | null = null;
  let problem: string | null = null;
  try {
    until = await work(last);
  } catch (error) {
    // Only the status: an answer of the API could repeat what was sent.
    problem =
      error instanceof SyncError || error instanceof HttpError
        ? error.message
        : error instanceof Anthropic.APIError && error.status
          ? error.status === 401 || error.status === 403
            ? refusedKey(error.status, env('ANTHROPIC_ADMIN_KEY') ?? '')
            : `The Claude Console answered ${error.status}.`
          : `No answer from ${source === 'n8n' ? 'n8n' : 'the Claude Console'}.`;
    logError(`aiCosts.sync.${source}`, new Error(problem));
  }
  await call('ai_sync_done', { p_source: source, p_until: until, p_error: problem });
}

async function syncAll(from: 'cron' | 'page'): Promise<void> {
  const last = (await aiCostsData()).sync;
  const minutes = from === 'cron' ? 5 : 15;
  await Promise.all([
    env('ANTHROPIC_ADMIN_KEY') ? runSource('anthropic', minutes, last.find((s) => s.source === 'anthropic'), syncConsole) : null,
    env('N8N_API_URL') && env('N8N_API_KEY') ? runSource('n8n', minutes, last.find((s) => s.source === 'n8n'), (s) => syncN8n(s, SCAN_LIMIT[from])) : null,
  ]);
}

// --- alerts ---------------------------------------------------------------------------------------------------------

const AREAS_PL: Partial<Record<string, string>> = { total: 'Wszystkie wydatki na AI', other: 'Pozostałe Claude API', subscriptions: 'Subskrypcje AI', infrastructure: 'Infrastruktura', automations: 'Automatyzacje n8n' };

/** One alert as a line of the Polish e-mail. */
export function alertLine({ kind, area, facts }: AlertDraft): [string, string] {
  const name = AREAS_PL[area] ?? areaName(area);
  if (kind === 'spent') return [name, `${usd(facts.spent!)} z limitu ${usd(facts.limit!)}${facts.share === 100 ? ' (limit przekroczony)' : ` (ponad ${facts.share}%)`}, prognoza na koniec miesiąca: ${usd(facts.forecast!)}`];
  if (kind === 'forecast') return [name, `prognoza ${usd(facts.forecast!)} przekracza limit ${usd(facts.limit!)}, dotąd wydane: ${usd(facts.spent!)}`];
  if (kind === 'spike') return [name, `nietypowy koszt ${dayName(facts.day!)}: ${usd(facts.spent!)} w jeden dzień, zwykle ok. ${usd(facts.usual!)}`];
  return ['Brak nowych danych', `${facts.source}: kwoty w panelu mogą być nieaktualne`];
}

const admins = async (): Promise<Recipient[]> => {
  const { data, error } = await db().from('profiles').select('id, email, full_name').eq('role', 'admin').is('deactivated_at', null);
  if (error) throw error;
  return (data ?? []).map((a) => ({ id: String(a.id), email: String(a.email ?? ''), name: String(a.full_name ?? a.email ?? '') }));
};

/** Sends the alerts that have not been sent yet, as one message. */
export async function sendAlerts(baseUrl: string): Promise<number> {
  const drafts = alertsNow(await aiCostsData(), today());
  if (!drafts.length) return 0;
  const added = new Set(await call<string[]>('ai_alerts_save', { p_rows: drafts.map(({ key, kind, area, title, body }) => ({ key, kind, area, title, body })) }));
  const fresh = drafts.filter((d) => added.has(d.key));
  if (!fresh.length) return 0;
  await notify(baseUrl, {
    module: 'ai-costs',
    kind: 'ai-costs.alert',
    to: await admins(),
    title: fresh.length === 1 ? fresh[0].title : `AI costs: ${fresh.length} alerts`,
    body: fresh.length === 1 ? fresh[0].body : fresh.map((d) => d.title).join('\n'),
    link: '/ai-costs',
    email: {
      module: 'Koszty AI',
      title: fresh.length === 1 ? 'Alert o wydatkach' : `Alerty o wydatkach (${fresh.length})`,
      lead: 'Panel kosztów AI zauważył coś, na co warto spojrzeć.',
      details: fresh.map(alertLine),
      button: 'Otwórz AI costs',
    },
  });
  return fresh.length;
}

/** The hourly run (Vercel Cron, production): asks the sources and sends new alerts. */
export async function runAiCosts(baseUrl: string): Promise<{ alerts: number }> {
  if (!isAvailable('ai-costs', process.env.VITE_HUB_MODULES)) return { alerts: 0 };
  await syncAll('cron');
  return { alerts: process.env.VERCEL_ENV === 'production' ? await sendAlerts(baseUrl) : 0 };
}

// --- endpoints ------------------------------------------------------------------------------------------------------

export function aiCostsGet(request: Request): Promise<Response> {
  return handle(async () => {
    await requireAiCosts(request);
    return json(await board());
  });
}

export function aiCostsPost(request: Request): Promise<Response> {
  return handle(async () => {
    const person = await requireAiCosts(request);
    const actor = person.full_name?.trim() || person.email;
    const body = await readJson<Record<string, unknown>>(request);
    if (body.action === 'sync') {
      await syncAll('page');
    } else if (body.action === 'budgets') {
      try {
        await call('ai_budgets_save', { p_budgets: cleanBudgets(body.budgets), p_actor: actor });
      } catch (error) {
        if (error instanceof AiCostsError) throw new HttpError(400, error.message);
        throw error;
      }
    } else if (body.action === 'area') {
      if (body.source !== 'anthropic' || typeof body.ref !== 'string' || !isArea(body.area) || !API_AREAS.includes(body.area)) throw new HttpError(400, 'Choose the area.');
      await call('ai_source_area', { p_source: body.source, p_ref: body.ref, p_area: body.area, p_actor: actor });
    } else if (body.action === 'tool') {
      const id = Number(body.id);
      if (!Number.isSafeInteger(id) || id < 1 || !(body.group === null || body.group === 'ai' || body.group === 'infra')) throw new HttpError(400, 'Choose how the tool counts.');
      await call('ai_tool_group', { p_id: id, p_group: body.group, p_actor: actor });
    } else {
      throw new HttpError(400, 'Unknown action.');
    }
    return json(await board());
  });
}
