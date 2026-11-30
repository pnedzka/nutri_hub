// Contracts for the home page's sales widgets and the contests, from the central database: those of the old intranet
// and those of the hub's Contracts module, once each (dashboard_api.contracts, db/central/dashboard_api.sql).
// Until the owner runs the new SQL, the database only has dashboard_api.intranet_contracts: then that one is read.

import type { ContractRow } from '../../shared/dashboard.js';
import { centralDb } from './central.js';
import { HttpError } from './http.js';
import { logError } from './monitoring.js';

/** A few minutes of caching per server instance (the intranet is synced hourly). */
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; rows: ContractRow[] }>();

/** PostgREST: no such function (the new SQL has not been run yet). */
const MISSING_FUNCTION = 'PGRST202';

/** The contracts (intranet and hub) made in [from, to), ISO times; cancelled ones are left out. */
export async function contractsBetween(from: string, to: string): Promise<ContractRow[]> {
  const key = `${from}|${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
  const api = centralDb().schema('dashboard_api');
  let { data, error } = await api.rpc('contracts', { p_from: from, p_to: to });
  if (error?.code === MISSING_FUNCTION) ({ data, error } = await api.rpc('intranet_contracts', { p_from: from, p_to: to }));
  if (error) {
    logError('dashboard.contracts', new Error(`dashboard_api.contracts failed (${error.code ?? 'unknown'})`), { code: error.code });
    throw new HttpError(
      error.code?.startsWith('PGRST') ? 503 : 500,
      error.code?.startsWith('PGRST')
        ? 'The central database is not ready for the dashboard yet (dashboard_api). Tell your administrator.'
        : 'The central database did not answer. Try again in a moment.',
    );
  }
  const rows = (data ?? []) as ContractRow[];
  cache.set(key, { at: Date.now(), rows });
  return rows;
}

