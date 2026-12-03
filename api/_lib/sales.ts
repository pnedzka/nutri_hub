// Sales performance (/sales): the board's view of the sales team (phase 1: administrators only, i.e. the board).
// Served by api/admin/users.ts with ?resource=sales, because the Hobby plan allows 12 functions and all are used.
//
//   GET ?resource=sales             → SalesBoard  (shared/salesApi.ts)
//   GET ?resource=sales&trader=<id> → SalesTrader (id = core.employees.id of the central database)
//
// The numbers are computed in the central database (schema reports) and read through dashboard_api.sales_board and
// dashboard_api.sales_trader (db/central/sales_reports_api.sql). The answers name clients and contracts: they never
// leave the server for anyone but an administrator, and nothing of them goes to the logs or Sentry.

import { isAvailable } from '../../shared/access.js';
import { traderIdOf, type SalesBoard, type SalesTrader } from '../../shared/salesApi.js';
import { requireAdmin } from './auth.js';
import { centralDb } from './central.js';
import { HttpError, handle, json } from './http.js';
import { logError } from './monitoring.js';

export const isSalesRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'sales';

/** A minute of caching per server instance: the views are computed live and take a moment. */
const CACHE_MS = 60 * 1000;
const cache = new Map<string, { at: number; value: unknown }>();

async function call<T>(fn: 'sales_board' | 'sales_trader', args: Record<string, unknown>): Promise<T | null> {
  const key = `${fn}:${JSON.stringify(args)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T | null;
  const { data, error } = await centralDb().schema('dashboard_api').rpc(fn, args);
  if (error) {
    logError(`sales.${fn}`, new Error(`dashboard_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
    throw new HttpError(
      error.code?.startsWith('PGRST') ? 503 : 500,
      error.code?.startsWith('PGRST')
        ? 'The central database is not ready for Sales performance yet (dashboard_api.sales_board). Tell your administrator.'
        : 'The central database did not answer. Try again in a moment.',
    );
  }
  cache.set(key, { at: Date.now(), value: data });
  return data as T | null;
}

export function salesGet(request: Request): Promise<Response> {
  return handle(() => board(request));
}

async function board(request: Request): Promise<Response> {
  if (!isAvailable('sales', process.env.VITE_HUB_MODULES)) throw new HttpError(404, 'Sales performance is not available yet.');
  await requireAdmin(request);
  const params = new URL(request.url).searchParams;
  if (params.has('trader')) {
    const id = traderIdOf(params.get('trader'));
    if (id == null) throw new HttpError(400, 'Unknown trader.');
    const trader = await call<SalesTrader>('sales_trader', { p_employee_id: id });
    if (!trader) throw new HttpError(404, 'This person is not in the sales reports.');
    return json(trader);
  }
  const board = await call<SalesBoard>('sales_board', {});
  if (!board) throw new HttpError(500, 'The central database returned no report.');
  return json(board);
}
