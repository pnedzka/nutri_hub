// Regulatory status (/regulatory, 11.12.2026): may a product be sold in Poland (EU novel food). Served by api/people.ts
// with ?resource=regulatory (12-function limit). Statuses come from the central database (core.v_product_regulatory
// through contracts_api.product_regulatory / regulatory_board / regulatory_changes / regulatory_restrictions,
// db/central/regulatory_api.sql); n8n keeps them up to date. Rules and labels: shared/regulatory.ts.
//
// productStatuses() is also used by Contracts (the warning and the required reason) and Purchase Manager (BID cards).
// Until the SQL is in the database, it answers with no statuses, so contracts keep working.

import { isAvailable, seesRegulatory } from '../../shared/access.js';
import {
  regStatus,
  type ProductRegulatory,
  type RegItem,
  type RegulatoryBoard,
  type RegulatoryChange,
  type RegulatoryRestriction,
  type RegulatoryRow,
} from '../../shared/regulatory.js';
import { requireUser } from './auth.js';
import { centralDb } from './central.js';
import { handle, HttpError, json } from './http.js';
import { logError } from './monitoring.js';

export const isRegulatoryRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'regulatory';

/** Whether the module (and with it the warnings in Contracts and Purchase Manager) is switched on here. */
export const regulatoryOn = () => isAvailable('regulatory', process.env.VITE_HUB_MODULES);

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await centralDb().schema('contracts_api').rpc(fn, args);
  if (!error) return data as T;
  logError(`regulatory.${fn}`, new Error(`contracts_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
  throw new HttpError(
    error.code?.startsWith('PGRST') ? 503 : 500,
    error.code?.startsWith('PGRST')
      ? 'The central database is not ready for regulatory status yet. Tell your administrator.'
      : 'The central database did not answer. Try again in a moment.',
  );
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function item(raw: unknown): RegItem {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    substance: text(r.substance) ?? '',
    part: typeof r.part === 'string' ? r.part : '',
    status: text(r.status) ?? 'pending',
    note: text(r.note),
    source: text(r.source) ?? 'eu_catalogue',
    confidence: num(r.confidence),
    reason: text(r.reason),
  };
}

export function toProductRegulatory(raw: unknown): ProductRegulatory {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    productId: Number(r.productId),
    product: text(r.product) ?? '',
    status: regStatus(r.status),
    items: Array.isArray(r.items) ? r.items.map(item) : [],
    note: text(r.note),
    checkedAt: text(r.checkedAt),
  };
}

function toRow(raw: unknown): RegulatoryRow {
  const r = (raw ?? {}) as Record<string, unknown>;
  return { ...toProductRegulatory(raw), category: text(r.category), sold12m: num(r.sold12m) ?? 0 };
}

/**
 * Statuses of catalogue products. Never throws: without the module, the SQL or the central database the answer is
 * empty, and Contracts and Purchase Manager simply show no warnings.
 */
export async function productStatuses(ids: readonly number[]): Promise<ProductRegulatory[]> {
  const list = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 200);
  if (!list.length || !regulatoryOn()) return [];
  try {
    const { data, error } = await centralDb().schema('contracts_api').rpc('product_regulatory', { p_ids: list });
    if (error) {
      // PGRST202: the function is not in the database yet (db/central/regulatory_api.sql).
      if (error.code !== 'PGRST202') logError('regulatory.product_regulatory', new Error(`product_regulatory failed (${error.code ?? 'unknown'})`), { code: error.code });
      return [];
    }
    return Array.isArray(data) ? data.map(toProductRegulatory) : [];
  } catch (error) {
    logError('regulatory.product_regulatory', error);
    return [];
  }
}

async function requireRegulatory(request: Request) {
  if (!regulatoryOn()) throw new HttpError(404, 'Regulatory status is not available yet.');
  const profile = await requireUser(request);
  if (!seesRegulatory(profile)) throw new HttpError(403, "You don't have access to Regulatory status. Ask your administrator.");
  return profile;
}

const ids = (value: string | null) =>
  (value ?? '')
    .split(',')
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);

export function regulatoryGet(request: Request): Promise<Response> {
  return handle(async () => {
    await requireRegulatory(request);
    const params = new URL(request.url).searchParams;
    switch (params.get('view') ?? 'board') {
      case 'products':
        return json({ products: await productStatuses(ids(params.get('ids'))) });
      case 'changes': {
        const rows = await call<Record<string, unknown>[]>('regulatory_changes', { p_limit: 200 });
        const changes: RegulatoryChange[] = (rows ?? []).map((r) => ({
          id: Number(r.id),
          source: r.source === 'union_list' ? 'union_list' : 'catalogue',
          code: String(r.code ?? ''),
          name: text(r.name),
          change: r.change === 'removed' ? 'removed' : r.change === 'changed' ? 'changed' : 'added',
          oldParts: r.oldParts ?? null,
          newParts: r.newParts ?? null,
          detectedAt: String(r.detectedAt ?? ''),
        }));
        return json({ changes });
      }
      case 'restrictions': {
        const rows = await call<Record<string, unknown>[]>('regulatory_restrictions', {});
        const restrictions: RegulatoryRestriction[] = (rows ?? []).map((r) => ({
          id: Number(r.id),
          substance: String(r.substance ?? ''),
          status: String(r.status ?? ''),
          note: text(r.note),
          legalBasis: text(r.legalBasis),
        }));
        return json({ restrictions });
      }
      case 'board': {
        const status = params.get('status');
        const raw = await call<Record<string, unknown>>('regulatory_board', {
          p_q: (params.get('q') ?? '').slice(0, 100) || null,
          p_status: status && status !== 'all' ? status : null,
          p_limit: Math.min(Math.max(Number(params.get('limit')) || 50, 1), 200),
          p_offset: Math.max(Number(params.get('offset')) || 0, 0),
        });
        const counts = (raw?.counts ?? {}) as Record<string, number>;
        const board: RegulatoryBoard = {
          counts,
          total: Number(raw?.total ?? 0),
          items: Array.isArray(raw?.items) ? raw.items.map(toRow) : [],
          updatedAt: text(raw?.updatedAt),
        };
        return json(board);
      }
      default:
        throw new HttpError(400, 'Unknown view.');
    }
  });
}
