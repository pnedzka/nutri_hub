// AI costs (/ai-costs, administrators only; README "AI costs"): what the company spends on AI and the tools it runs on.
// The page's first job is to keep spending under control: budgets, the forecast for the end of the month and alerts.
// These rules are shared: the page, the alerts (api/_lib/aiCosts.ts) and the AI Assistant count the same way.
//
// Where the numbers come from:
//   usage    – official daily usage and cost of the Claude API from the Claude Console, per key and model. The truth.
//   calls    – single calls we know in detail (n8n workflows, the Intranet's functions), priced with shared/aiPrices.ts.
//              They split an area into workflows and functions, and cover the last hours the Console does not have yet.
//   invoices – subscriptions and services from Tool invoices, in USD at the rate of the invoice's day. Credits bought
//              for the Claude API are a prepayment: counted only for a month without data from the Console.
// Days are UTC, like in the Claude Console.

import { formatMoney, formatWholeMoney } from './format.js';

export const AREAS = ['automations', 'intranet', 'code-review', 'owner-lookup', 'neutralizer', 'other', 'subscriptions', 'infrastructure'] as const;
export type Area = (typeof AREAS)[number];
/** Areas a Claude API key can belong to; the other two come from invoices. */
export const API_AREAS = AREAS.slice(0, 6) as readonly Area[];

export const AREA_NAMES: Record<Area, string> = {
  automations: 'n8n automations',
  intranet: 'Intranet',
  'code-review': 'Code review',
  'owner-lookup': 'HubSpot owner lookup',
  neutralizer: 'Document neutralizer',
  other: 'Other Claude API',
  subscriptions: 'AI subscriptions',
  infrastructure: 'Infrastructure',
};

/** One colour per area, always the same (checked for colour blindness in this order). */
export const AREA_COLORS: Record<Area, string> = {
  automations: '#257de0',
  intranet: '#f47230',
  'code-review': '#00b894',
  'owner-lookup': '#f2a600',
  neutralizer: '#ee7fac',
  other: '#008a17',
  subscriptions: '#6a4ce2',
  infrastructure: '#ec4647',
};

export type BudgetArea = Area | 'total';
export const isArea = (value: unknown): value is Area => (AREAS as readonly unknown[]).includes(value);
export const isBudgetArea = (value: unknown): value is BudgetArea => value === 'total' || isArea(value);
export const areaName = (area: BudgetArea) => (area === 'total' ? 'All AI spending' : AREA_NAMES[area]);

/** The Intranet's own functions that call Claude (core.ai_calls.ref). */
export const INTRANET_FEATURES = {
  'ai-assistant': 'AI Assistant',
  'assistant-insights': 'AI Assistant: Insights',
  regulatory: 'Regulatory check',
  'complaint-mails': 'Complaints: reading e-mails',
  recruitment: 'Recruitment: reading CVs',
  'sales-reports': 'Sales reports',
} as const;
export type IntranetFeature = keyof typeof INTRANET_FEATURES;

export type SourceKind = 'anthropic' | 'n8n' | 'intranet';

export interface Tokens {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export interface UsageRow extends Tokens {
  day: string;
  ref: string;
  model: string;
  requests: number;
  cost: number;
}
export interface CallRow extends UsageRow {
  source: 'n8n' | 'intranet';
}
export interface AiSource {
  source: SourceKind;
  ref: string;
  name: string;
  area: Area;
  /** Assigned by an administrator, not guessed from the name. */
  manual: boolean;
}
export interface AiInvoice {
  toolId: number;
  month: string;
  issuedOn: string | null;
  amount: number;
  currency: string;
  /** In USD; null when there is no exchange rate for the currency. */
  usd: number | null;
  /** Credits bought for the Claude API (a prepayment), not a subscription. */
  credits: boolean;
}
export interface AiTool {
  id: number;
  name: string;
  account: string;
  cycle: string;
  active: boolean;
  /** 'ai' = AI subscription, 'infra' = what the AI work runs on, null = not counted here. */
  group: 'ai' | 'infra' | null;
}
export interface AiAlert {
  id: number;
  kind: AlertKind;
  area: BudgetArea;
  title: string;
  body: string;
  at: string;
}
export interface AiSync {
  source: 'anthropic' | 'n8n';
  attemptedAt: string | null;
  syncedAt: string | null;
  dataUntil: string | null;
  error: string | null;
}

export interface AiCostsData {
  usage: UsageRow[];
  calls: CallRow[];
  sources: AiSource[];
  budgets: Partial<Record<BudgetArea, number>>;
  alerts: AiAlert[];
  sync: AiSync[];
  tools: AiTool[];
  invoices: AiInvoice[];
}
/** What the page gets: the data and which sources this server can ask itself. */
export interface AiCostsBoard extends AiCostsData {
  today: string;
  connected: { anthropic: boolean; n8n: boolean };
}

// --- days and months ------------------------------------------------------------------------------------------------

export const isMonth = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export const monthOf = (day: string) => day.slice(0, 7);
export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}
export const daysInMonth = (month: string) => Number(addDays(`${shiftMonth(month, 1)}-01`, -1).slice(8));
export const monthDays = (month: string) => Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month: string) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
export const dayName = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1].slice(0, 3)}`;

/** The first month the page can show: five before this one. */
export const firstMonth = (today: string) => shiftMonth(monthOf(today), -5);

// --- formatting -----------------------------------------------------------------------------------------------------

/** Costs in dollars: "1 240 USD", "12.40 USD", "0.03 USD", "<0.01 USD". */
export function usd(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs === 0) return '0 USD';
  if (abs < 0.01) return `${sign}<0.01 USD`;
  return `${sign}${abs >= 99.995 ? formatWholeMoney(abs, 'USD') : formatMoney(abs, 'USD')}`;
}
/** "950", "12.4K", "3.1M", "1.2B". */
export function compact(value: number): string {
  for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
    if (value >= size) return `${(value / size).toFixed(value / size >= 100 ? 0 : 1).replace(/\.0$/, '')}${unit}`;
  }
  return String(Math.round(value));
}
export const percent = (value: number) => `${Math.round(value * 100)}%`;
/** "Claude Sonnet 5.6" from "claude-sonnet-5-6". */
export function modelName(id: string): string {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{6,})?$/.exec(id);
  return match ? `Claude ${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ''}` : id;
}
export const toolLabel = (tool: Pick<AiTool, 'name' | 'account'>) => (tool.account ? `${tool.name} (${tool.account})` : tool.name);

// --- guessing the area of a source ----------------------------------------------------------------------------------

/** The area of a new API key from its name; an administrator can change it on the Sources tab. */
export function guessArea(name: string): Area {
  const n = name.toLowerCase();
  if (/n8n|automat/.test(n)) return 'automations';
  if (/review|github/.test(n)) return 'code-review';
  if (/whois|owner|lookup/.test(n)) return 'owner-lookup';
  if (/neutral|document/.test(n)) return 'neutralizer';
  if (/hub|intranet|apex/.test(n)) return 'intranet';
  return 'other';
}

// --- one month ------------------------------------------------------------------------------------------------------

export type AreaCosts = Record<Area, number>;
const zero = (): AreaCosts => Object.fromEntries(AREAS.map((a) => [a, 0])) as AreaCosts;
const sum = (costs: AreaCosts) => AREAS.reduce((total, area) => total + costs[area], 0);

const callArea = (row: CallRow): Area => (row.source === 'n8n' ? 'automations' : 'intranet');

interface ApiCosts {
  /** The cost of every day with any data, per area. */
  days: Map<string, AreaCosts>;
  /** The first day of official data, or null without any. */
  from: string | null;
  /** The first day the official data does not cover to the end (null without any). */
  open: string | null;
}

/**
 * Claude API costs per day. A finished day is what the Console says. For the last hours, which the Console does not have
 * yet, an area is at least what its own calls add up to; without any official data the calls are all we know.
 */
function apiCosts(data: AiCostsData): ApiCosts {
  const areaOf = new Map(data.sources.filter((s) => s.source === 'anthropic').map((s) => [s.ref, s.area]));
  const mapped = new Set(areaOf.values());
  const from = data.usage.reduce<string | null>((min, r) => (min === null || r.day < min ? r.day : min), null);
  const until = data.sync.find((s) => s.source === 'anthropic')?.dataUntil;
  const open = from === null ? null : (until?.slice(0, 10) ?? data.usage.reduce((max, r) => (r.day > max ? r.day : max), from));
  const days = new Map<string, AreaCosts>();
  const at = (map: Map<string, AreaCosts>, day: string) => map.get(day) ?? map.set(day, zero()).get(day)!;
  for (const row of data.usage) at(days, row.day)[areaOf.get(row.ref) ?? 'other'] += row.cost;
  const own = new Map<string, AreaCosts>();
  for (const row of data.calls) at(own, row.day)[callArea(row)] += row.cost;
  for (const [day, costs] of own) {
    if (from !== null && day >= from && day < open!) continue;
    const officialDay = days.has(day);
    for (const area of API_AREAS) {
      if (costs[area] > 0 && (!officialDay || mapped.has(area))) at(days, day)[area] = Math.max(at(days, day)[area], costs[area]);
    }
  }
  return { days, from, open };
}

const officialMonth = (api: ApiCosts, month: string) => api.from !== null && monthOf(api.from) <= month && monthOf(api.open!) >= month;

export interface FixedCost {
  toolId: number;
  name: string;
  area: Area;
  usd: number;
  amount: number;
  currency: string;
  day: string;
  /** A monthly invoice that has not come yet: last month's amount. */
  expected: boolean;
}

const fixedArea = (tool: AiTool): Area => (tool.group === 'ai' ? 'subscriptions' : 'infrastructure');
const invoiceDay = (i: AiInvoice) => (i.issuedOn && monthOf(i.issuedOn) === i.month ? i.issuedOn : `${i.month}-01`);

function fixedCosts(data: AiCostsData, month: string, withExpected: boolean): FixedCost[] {
  const costs: FixedCost[] = [];
  for (const tool of data.tools) {
    if (!tool.group) continue;
    const own = data.invoices.filter((i) => i.toolId === tool.id && !i.credits && i.usd !== null && i.usd > 0);
    const line = (i: AiInvoice, day: string, expected: boolean): FixedCost => ({ toolId: tool.id, name: toolLabel(tool), area: fixedArea(tool), usd: i.usd!, amount: i.amount, currency: i.currency, day, expected });
    const now = own.filter((i) => i.month === month);
    costs.push(...now.map((i) => line(i, invoiceDay(i), false)));
    if (!withExpected || now.length || !tool.active || tool.cycle !== 'monthly') continue;
    const last = [1, 2].map((back) => shiftMonth(month, -back)).find((m) => own.some((i) => i.month === m));
    if (!last) continue;
    for (const i of own.filter((x) => x.month === last)) {
      const day = Math.min(Number(invoiceDay(i).slice(8)), daysInMonth(month));
      costs.push(line(i, `${month}-${String(day).padStart(2, '0')}`, true));
    }
  }
  return costs.sort((a, b) => a.day.localeCompare(b.day) || b.usd - a.usd);
}

/** One line under an area: a key, a workflow, a function or a tool. */
export interface CostItem {
  id: string;
  name: string;
  kind: SourceKind | 'invoice' | 'rest';
  usd: number;
  tokens: number;
  requests: number;
  /** The whole month before. */
  before: number;
}
export interface AreaView {
  area: Area;
  spent: number;
  forecast: number;
  before: number;
  items: CostItem[];
}
export interface ModelView extends Tokens {
  model: string;
  requests: number;
  usd: number;
}
export interface DayView {
  day: string;
  /** Claude API only, per area. */
  api: AreaCosts;
  apiTotal: number;
  /** Everything from the start of the month to the end of this day; null for days that have not come. */
  spent: number | null;
  /** The forecast line: from today to the end of the month; null before. */
  forecast: number | null;
}
export interface MonthView {
  month: string;
  current: boolean;
  /** Claude API costs come from the Console (otherwise from credit invoices and our own calls). */
  official: boolean;
  spent: number;
  forecast: number;
  /** The whole month before. */
  before: number;
  api: number;
  fixed: number;
  /** The Claude API per day: the average of the last two weeks. */
  apiPerDay: number;
  daysLeft: number;
  areas: AreaView[];
  days: DayView[];
  fixedCosts: FixedCost[];
  models: ModelView[];
  tokens: Tokens & { requests: number };
}

const add = (into: Tokens & { requests: number }, row: UsageRow) => {
  into.input += row.input;
  into.cacheWrite += row.cacheWrite;
  into.cacheRead += row.cacheRead;
  into.output += row.output;
  into.requests += row.requests;
};
export const allTokens = (t: Tokens) => t.input + t.cacheWrite + t.cacheRead + t.output;

/** Actual costs of a month up to `last` (inclusive): API per day and area, and invoices. */
function actuals(data: AiCostsData, api: ApiCosts, month: string, last: string) {
  const official = officialMonth(api, month);
  const days = new Map<string, AreaCosts>();
  for (const day of monthDays(month)) if (day <= last) days.set(day, { ...(api.days.get(day) ?? zero()) });
  if (!official) {
    // Credits bought in the month stand for the usage our own calls do not explain.
    const credits = data.invoices.filter((i) => i.credits && i.month === month && (i.usd ?? 0) > 0 && invoiceDay(i) <= last);
    const bought = credits.reduce((t, i) => t + i.usd!, 0);
    const known = [...days.values()].reduce((t, c) => t + sum(c), 0);
    const rest = Math.max(0, bought - known);
    for (const i of credits) if (bought > 0) days.get(invoiceDay(i))!.other += (rest * i.usd!) / bought;
  }
  return { official, days };
}

/** The usual cost of a working day and of a weekend day per area: the last 14 finished days with data. */
function usualDays(api: ApiCosts, today: string): { week: AreaCosts; weekend: AreaCosts } {
  const end = api.open !== null && api.open < today ? api.open : today; // the first day that is not finished
  const first = [...api.days.keys()].reduce<string | null>((min, d) => (min === null || d < min ? d : min), null);
  const totals = { week: zero(), weekend: zero() };
  const counts = { week: 0, weekend: 0 };
  for (let back = 1; back <= 14; back++) {
    const day = addDays(end, -back);
    if (first === null || day < first) break;
    const kind = isWeekend(day) ? 'weekend' : 'week';
    counts[kind]++;
    const costs = api.days.get(day);
    if (costs) for (const area of API_AREAS) totals[kind][area] += costs[area];
  }
  const all = counts.week + counts.weekend;
  const average = (kind: 'week' | 'weekend') => {
    const result = zero();
    for (const area of API_AREAS) {
      if (counts[kind]) result[area] = totals[kind][area] / counts[kind];
      else if (all) result[area] = (totals.week[area] + totals.weekend[area]) / all;
    }
    return result;
  };
  return { week: average('week'), weekend: average('weekend') };
}

export function monthView(data: AiCostsData, month: string, today: string): MonthView {
  const api = apiCosts(data);
  const current = month === monthOf(today);
  const last = current ? today : `${month}-${daysInMonth(month)}`;
  const { official, days: apiDays } = actuals(data, api, month, last);
  const fixed = fixedCosts(data, month, current);
  const paid = fixed.filter((f) => !f.expected && f.day <= last);
  const later = fixed.filter((f) => f.expected || f.day > last);

  const spentBy = zero();
  for (const costs of apiDays.values()) for (const area of API_AREAS) spentBy[area] += costs[area];
  for (const f of paid) spentBy[f.area] += f.usd;

  // The forecast: what is spent, the usual cost of the days left (also of the hours the data does not have yet), and the
  // monthly invoices still to come.
  const usual = usualDays(api, today);
  const forecastBy = { ...spentBy };
  const added = new Map<string, number>();
  if (current) {
    const open = official && api.open !== null && api.open < today ? api.open : today;
    for (const day of monthDays(month)) {
      if (day < open) continue;
      for (const area of API_AREAS) {
        const more = Math.max(0, (isWeekend(day) ? usual.weekend : usual.week)[area] - (apiDays.get(day)?.[area] ?? 0));
        forecastBy[area] += more;
        added.set(day, (added.get(day) ?? 0) + more);
      }
    }
    if (!official) {
      // Only invoices for the API: credits bought in a usual month (the last three), if that is more.
      const months = [1, 2, 3].map((back) => shiftMonth(month, -back));
      const bought = months.map((m) => data.invoices.filter((i) => i.credits && i.month === m).reduce((t, i) => t + (i.usd ?? 0), 0)).filter((v) => v > 0);
      const typical = bought.length ? bought.reduce((a, b) => a + b, 0) / bought.length : 0;
      const more = Math.max(0, typical - API_AREAS.reduce((t, a) => t + forecastBy[a], 0));
      forecastBy.other += more;
      const left = monthDays(month).filter((d) => d >= today);
      for (const day of left) added.set(day, (added.get(day) ?? 0) + more / left.length);
    }
    for (const f of later) {
      forecastBy[f.area] += f.usd;
      const day = f.day < today ? today : f.day;
      added.set(day, (added.get(day) ?? 0) + f.usd);
    }
  }

  // The month before, whole: invoices come on different days, so the forecast is compared with a full month.
  const prevMonth = shiftMonth(month, -1);
  const prevLast = `${prevMonth}-${daysInMonth(prevMonth)}`;
  const prevApi = actuals(data, api, prevMonth, prevLast).days;
  const prevFixed = fixedCosts(data, prevMonth, false).filter((f) => f.day <= prevLast);
  const beforeBy = zero();
  for (const costs of prevApi.values()) for (const area of API_AREAS) beforeBy[area] += costs[area];
  for (const f of prevFixed) beforeBy[f.area] += f.usd;

  // Lines under the areas.
  const names = new Map(data.sources.map((s) => [`${s.source}:${s.ref}`, s]));
  const items = new Map<string, CostItem & { area: Area }>();
  const item = (area: Area, kind: CostItem['kind'], ref: string, name: string) => {
    const id = `${kind}:${ref}`;
    return items.get(id) ?? items.set(id, { id, area, kind, name, usd: 0, tokens: 0, requests: 0, before: 0 }).get(id)!;
  };
  const inMonth = (day: string) => day >= `${month}-01` && day <= last;
  const inBefore = (day: string) => day >= `${prevMonth}-01` && day <= prevLast;
  const detail = zero();
  for (const row of data.calls) {
    if (!inMonth(row.day) && !inBefore(row.day)) continue;
    const area = callArea(row);
    const line = item(area, row.source, row.ref, names.get(`${row.source}:${row.ref}`)?.name ?? INTRANET_FEATURES[row.ref as IntranetFeature] ?? row.ref);
    if (inBefore(row.day)) line.before += row.cost;
    else {
      line.usd += row.cost;
      line.tokens += allTokens(row);
      line.requests += row.requests;
      detail[area] += row.cost;
    }
  }
  for (const row of data.usage) {
    if (!inMonth(row.day) && !inBefore(row.day)) continue;
    const source = names.get(`anthropic:${row.ref}`);
    const line = item(source?.area ?? 'other', 'anthropic', row.ref, source?.name ?? 'Unnamed key');
    if (inBefore(row.day)) line.before += row.cost;
    else {
      line.usd += row.cost;
      line.tokens += allTokens(row);
      line.requests += row.requests;
    }
  }
  for (const f of paid) item(f.area, 'invoice', String(f.toolId), f.name).usd += f.usd;
  for (const f of prevFixed) item(f.area, 'invoice', String(f.toolId), f.name).before += f.usd;

  const areas = AREAS.map((area): AreaView => {
    let own = [...items.values()].filter((i) => i.area === area && (i.usd > 0 || i.before > 0));
    // An area we know call by call shows its workflows or functions, and what they do not explain; otherwise its keys.
    if (detail[area] > 0) {
      const rest = spentBy[area] - detail[area];
      own = own.filter((i) => i.kind !== 'anthropic');
      if (rest > Math.max(0.01, spentBy[area] * 0.02)) own.push({ id: `rest:${area}`, area, kind: 'rest', name: 'Not itemised', usd: rest, tokens: 0, requests: 0, before: 0 });
    } else if (area === 'other' && !official && spentBy.other > 0) {
      own.push({ id: 'rest:other', area, kind: 'rest', name: 'Claude API credits bought', usd: spentBy.other, tokens: 0, requests: 0, before: beforeBy.other });
    }
    return { area, spent: spentBy[area], forecast: forecastBy[area], before: beforeBy[area], items: own.map(({ id, name, kind, usd: cost, tokens: used, requests, before }) => ({ id, name, kind, usd: cost, tokens: used, requests, before })).sort((a, b) => b.usd - a.usd || b.before - a.before) };
  });

  // Tokens and models: from the Console, or from our own calls when it has nothing for the month.
  const tokens = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, requests: 0 };
  const models = new Map<string, ModelView>();
  for (const row of official ? data.usage : data.calls) {
    if (!inMonth(row.day)) continue;
    const m = models.get(row.model) ?? models.set(row.model, { model: row.model, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, requests: 0, usd: 0 }).get(row.model)!;
    add(m, row);
    add(tokens, row);
    m.usd += row.cost;
  }

  let running = 0;
  let ahead = 0;
  const spent = sum(spentBy);
  const days = monthDays(month).map((day): DayView => {
    const costs = apiDays.get(day);
    if (costs) running += sum(costs) + paid.filter((f) => f.day === day).reduce((t, f) => t + f.usd, 0);
    ahead += added.get(day) ?? 0;
    return { day, api: costs ?? zero(), apiTotal: costs ? sum(costs) : 0, spent: costs ? running : null, forecast: current && day >= today ? spent + ahead : null };
  });

  const daysLeft = current ? monthDays(month).filter((d) => d > today).length : 0;
  return {
    month,
    current,
    official,
    spent,
    forecast: sum(forecastBy),
    before: sum(beforeBy),
    api: API_AREAS.reduce((t, a) => t + spentBy[a], 0),
    fixed: spentBy.subscriptions + spentBy.infrastructure,
    apiPerDay: (sum(usual.week) * 5 + sum(usual.weekend) * 2) / 7,
    daysLeft,
    areas,
    days,
    fixedCosts: fixed,
    models: [...models.values()].sort((a, b) => b.usd - a.usd),
    tokens,
  };
}

/**
 * One day of `monthView`: its areas with their items, and its models. Credits bought are left out: they are a prepayment
 * that stands for a month, not for the day they were bought. `complete` = the Console has the whole day.
 */
export function dayView(data: AiCostsData, day: string, today: string): Pick<MonthView, 'spent' | 'api' | 'fixed' | 'areas' | 'models'> & { complete: boolean } {
  const only = <T extends { day: string }>(rows: T[]) => rows.filter((r) => r.day === day);
  const invoices = data.invoices.filter((i) => !i.credits && invoiceDay(i) === day);
  const { spent, api, fixed, areas, models } = monthView({ ...data, usage: only(data.usage), calls: only(data.calls), invoices }, monthOf(day), today);
  const { from, open } = apiCosts(data);
  return { spent, api, fixed, areas, models, complete: from !== null && day >= from && day < open! };
}

// --- budgets --------------------------------------------------------------------------------------------------------

export type BudgetLevel = 'ok' | 'warning' | 'over';
export interface BudgetState {
  area: BudgetArea;
  limit: number;
  spent: number;
  forecast: number;
  level: BudgetLevel;
}

export const spentOn = (view: MonthView, area: BudgetArea) => (area === 'total' ? view.spent : view.areas.find((a) => a.area === area)!.spent);
export const forecastOf = (view: MonthView, area: BudgetArea) => (area === 'total' ? view.forecast : view.areas.find((a) => a.area === area)!.forecast);

export function budgetStates(view: MonthView, budgets: AiCostsData['budgets']): BudgetState[] {
  return (['total', ...AREAS] as BudgetArea[]).flatMap((area) => {
    const limit = budgets[area];
    if (!limit) return [];
    const spent = spentOn(view, area);
    const forecast = forecastOf(view, area);
    return [{ area, limit, spent, forecast, level: spent >= limit ? 'over' : spent >= limit * 0.8 || forecast > limit ? 'warning' : 'ok' }];
  });
}

/** What the Claude API may cost per day until the end of the month to stay within the budget for everything. */
export function safePerDay(view: MonthView, limit: number): number {
  const coming = view.areas.filter((a) => !API_AREAS.includes(a.area)).reduce((t, a) => t + a.forecast - a.spent, 0);
  return Math.max(0, (limit - view.spent - coming) / Math.max(1, view.daysLeft));
}

// --- alerts ---------------------------------------------------------------------------------------------------------

export type AlertKind = 'spent' | 'forecast' | 'spike' | 'stale';
export interface AlertDraft {
  /** Each alert is sent once; a changed limit counts anew. */
  key: string;
  kind: AlertKind;
  area: BudgetArea;
  title: string;
  body: string;
  /** For the e-mail in Polish. */
  facts: { limit?: number; spent?: number; forecast?: number; day?: string; usual?: number; share?: number; source?: string };
}

/** The forecast says little on the first days of a month. */
export const FORECAST_FROM_DAY = 5;
/** An unusual day costs at least this many times the usual one, and this many dollars more. */
export const SPIKE_TIMES = 2.5;
export const SPIKE_USD = 5;
/** Hours without a successful sync before the panel says it is blind. */
const STALE_HOURS = 30;

export function alertsNow(data: AiCostsData, today: string, now = new Date()): AlertDraft[] {
  const month = monthOf(today);
  const view = monthView(data, month, today);
  const alerts: AlertDraft[] = [];
  for (const { area, limit, spent, forecast } of budgetStates(view, data.budgets)) {
    const share = spent / limit;
    // Only the highest step reached: a jump over two steps is one message.
    const step = [100, 80, 50].find((s) => share * 100 >= s);
    const heading = step !== 100 && forecast > limit && Number(today.slice(8)) >= FORECAST_FROM_DAY;
    // Half of the budget is only worth a word when nothing worse is said about it.
    if (step && !(step === 50 && heading)) {
      alerts.push({
        key: `spent:${area}:${month}:${limit}:${step}`,
        kind: 'spent',
        area,
        title: step === 100 ? `${areaName(area)}: over the budget for ${monthName(month)}` : `${areaName(area)}: ${Math.floor(share * 100)}% of the budget used`,
        body: `${usd(spent)} of ${usd(limit)} so far; the forecast for the month is ${usd(forecast)}.`,
        facts: { limit, spent, forecast, share: step },
      });
    }
    if (heading) {
      alerts.push({
        key: `forecast:${area}:${month}:${limit}`,
        kind: 'forecast',
        area,
        title: `${areaName(area)}: heading over the budget`,
        body: `At this pace ${monthName(month)} ends at ${usd(forecast)}, ${usd(forecast - limit)} over the limit of ${usd(limit)}.`,
        facts: { limit, spent, forecast },
      });
    }
  }

  // An unusual day on the Claude API: yesterday, or today already.
  const api = apiCosts(data);
  for (const day of [addDays(today, -1), today]) {
    const before = Array.from({ length: 14 }, (_, i) => addDays(day, -i - 1)).filter((d) => [...api.days.keys()].some((k) => k <= d));
    if (before.length < 5) continue;
    for (const area of API_AREAS) {
      const cost = api.days.get(day)?.[area] ?? 0;
      const usual = before.reduce((t, d) => t + (api.days.get(d)?.[area] ?? 0), 0) / before.length;
      if (cost < usual * SPIKE_TIMES || cost - usual < SPIKE_USD) continue;
      alerts.push({
        key: `spike:${area}:${day}`,
        kind: 'spike',
        area,
        title: `${areaName(area)}: unusual cost on ${dayName(day)}`,
        body: `${usd(cost)} in one day; usually about ${usd(usual)}.`,
        facts: { spent: cost, usual, day },
      });
    }
  }

  for (const s of data.sync) {
    if (!s.error || (s.syncedAt && now.getTime() - Date.parse(s.syncedAt) < STALE_HOURS * 3_600_000)) continue;
    const source = s.source === 'n8n' ? 'n8n' : 'Claude Console';
    alerts.push({
      key: `stale:${s.source}:${s.syncedAt?.slice(0, 10) ?? 'never'}`,
      kind: 'stale',
      area: 'total',
      title: `AI costs: no new data from ${source}`,
      body: s.syncedAt ? `The last successful read was on ${dayName(s.syncedAt.slice(0, 10))}. Budgets may be out of date.` : 'It has never answered. Check the key under Budgets and sources.',
      facts: { source },
    });
  }
  return alerts;
}

// --- changes from the page ------------------------------------------------------------------------------------------

export class AiCostsError extends Error {}

/** Limits from the form: a positive amount, or null to remove the limit. */
export function cleanBudgets(input: unknown): Partial<Record<BudgetArea, number | null>> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AiCostsError('Enter the budgets.');
  const result: Partial<Record<BudgetArea, number | null>> = {};
  for (const [area, value] of Object.entries(input)) {
    if (!isBudgetArea(area)) throw new AiCostsError('This area does not exist.');
    if (value === null) result[area] = null;
    else if (typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 100_000) result[area] = Math.round(value * 100) / 100;
    else throw new AiCostsError(`${areaName(area)}: enter an amount from 1 to 100 000 USD, or leave it empty.`);
  }
  if (!Object.keys(result).length) throw new AiCostsError('Nothing has changed.');
  return result;
}
