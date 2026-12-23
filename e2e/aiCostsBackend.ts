import type { Request } from '@playwright/test';
import { addDays, AiCostsError, cleanBudgets, firstMonth, shiftMonth, type AiCostsBoard, type Area, type CallRow, type UsageRow } from '../shared/aiCosts.ts';

// AI costs (api/_lib/aiCosts.ts, db/central/ai_costs.sql) in memory. Every key, workflow, tool and amount is made up.

export type AiCostsFake = AiCostsBoard;

export function aiCostsFake(): AiCostsFake {
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const usage: UsageRow[] = [];
  const calls: CallRow[] = [];
  const row = (day: string, ref: string, model: string, cost: number): UsageRow => ({
    day, ref, model, cost, input: Math.round(cost * 90_000), cacheWrite: Math.round(cost * 20_000), cacheRead: Math.round(cost * 400_000), output: Math.round(cost * 30_000), requests: Math.ceil(cost * 40),
  });
  let i = 0;
  for (let day = `${firstMonth(today)}-01`; day <= today; day = addDays(day, 1), i++) {
    const weekend = [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
    // A wave instead of chance, so every run looks the same.
    const wave = 1 + 0.35 * Math.sin(i * 1.7) + 0.2 * Math.sin(i * 0.6);
    const scale = (weekend ? 0.25 : 1) * wave * (0.6 + i / 300);
    usage.push(row(day, 'key-auto', 'claude-sonnet-5-6', 1.8 * scale), row(day, 'key-auto', 'claude-haiku-5-5', 0.4 * scale), row(day, 'key-apps', 'claude-opus-5-6', 0.9 * scale), row(day, 'key-lookup', 'claude-haiku-5-5', 0.3 * scale));
    if (!weekend) usage.push(row(day, 'svac-review', 'claude-sonnet-5-5', 0.8 * wave));
    calls.push({ ...row(day, 'wf-1', 'claude-sonnet-5-6', 1.2 * scale), source: 'n8n' }, { ...row(day, 'wf-2', 'claude-sonnet-5-6', 0.5 * scale), source: 'n8n' }, { ...row(day, 'wf-3', 'claude-haiku-5-5', 0.3 * scale), source: 'n8n' });
    calls.push({ ...row(day, 'sales-reports', 'claude-opus-5-6', 0.5 * scale), source: 'intranet' }, { ...row(day, 'recruitment', 'claude-haiku-5-5', 0.2 * scale), source: 'intranet' });
  }
  const source = (kind: 'anthropic' | 'n8n', ref: string, name: string, area: Area) => ({ source: kind, ref, name, area, manual: false });
  const tool = (id: number, name: string, group: 'ai' | 'infra' | null) => ({ id, name, account: '', cycle: 'monthly', active: true, group });
  const months = [0, 1, 2, 3, 4, 5].map((back) => shiftMonth(month, -back));
  // The first tool's invoice of this month has not come yet.
  const invoices = months.flatMap((m, back) =>
    ([[1, 90, 'EUR', 98.5], [2, 25, 'USD', 25], [3, 60, 'EUR', 65.7], [4, 20, 'USD', 20]] as const).filter(([id]) => back > 0 || id !== 1).map(([toolId, amount, currency, usd]) => ({ toolId, month: m, issuedOn: `${m}-01`, amount, currency, usd, credits: false })),
  );
  return {
    today,
    connected: { anthropic: true, n8n: true },
    usage,
    calls,
    sources: [
      source('anthropic', 'key-auto', 'automations-key', 'automations'),
      source('anthropic', 'key-apps', 'apps-key', 'intranet'),
      source('anthropic', 'key-lookup', 'spare-key', 'other'),
      source('anthropic', 'svac-review', 'Service account', 'code-review'),
      source('n8n', 'wf-1', 'Morning report', 'automations'),
      source('n8n', 'wf-2', 'Mail sorter', 'automations'),
      source('n8n', 'wf-3', 'Offer reader', 'automations'),
    ],
    budgets: {},
    alerts: [],
    sync: [
      { source: 'anthropic', attemptedAt: new Date().toISOString(), syncedAt: new Date().toISOString(), dataUntil: new Date().toISOString(), error: null },
      { source: 'n8n', attemptedAt: new Date().toISOString(), syncedAt: new Date().toISOString(), dataUntil: new Date().toISOString(), error: null },
    ],
    tools: [tool(1, 'Chatty Pro', 'ai'), tool(2, 'Notewise AI', 'ai'), tool(3, 'Flowly Cloud', 'infra'), tool(4, 'Basely', 'infra'), tool(5, 'Acme CRM', null)],
    invoices,
  };
}

export function aiCostsAnswer(fake: AiCostsFake, request: Request, me: { role: string }): { body: unknown; status?: number } {
  if (me.role !== 'admin') return { status: 403, body: { error: 'This feature is available to administrators only.' } };
  if (request.method() === 'GET') return { body: fake };
  const body = request.postDataJSON() as { action: string; budgets?: unknown; ref?: string; area?: Area; id?: number; group?: 'ai' | 'infra' | null };
  try {
    if (body.action === 'budgets') {
      const clean = cleanBudgets(body.budgets);
      fake.budgets = Object.fromEntries(Object.entries({ ...fake.budgets, ...clean }).filter(([, limit]) => limit !== null)) as AiCostsFake['budgets'];
    }
    if (body.action === 'area') Object.assign(fake.sources.find((s) => s.ref === body.ref)!, { area: body.area, manual: true });
    if (body.action === 'tool') Object.assign(fake.tools.find((t) => t.id === body.id)!, { group: body.group });
    return { body: fake };
  } catch (error) {
    if (error instanceof AiCostsError) return { status: 400, body: { error: error.message } };
    throw error;
  }
}
