// Regulatory status (/regulatory, 11.12.2026): may a product be sold in Poland (EU novel food). Served by api/people.ts
// with ?resource=regulatory (12-function limit). Statuses come from the central database (core.v_product_regulatory
// through contracts_api.product_regulatory / regulatory_board / regulatory_changes / regulatory_restrictions,
// db/central/regulatory_api.sql); n8n keeps them up to date. Rules and labels: shared/regulatory.ts.
//
// productStatuses() is also used by Contracts (the warning and the required reason) and Purchase Manager (BID cards).
// Until the SQL is in the database, it answers with no statuses, so contracts keep working.

import Anthropic from '@anthropic-ai/sdk';
import { isAvailable, seesRegulatory, toApps } from '../../shared/access.js';
import {
  ASSESSMENT_SCHEMA,
  cleanQuery,
  parseCompactLine,
  regStatus,
  type ProductRegulatory,
  type RegItem,
  type RegulatoryBoard,
  type RegSearchItem,
  type RegSearchProduct,
  type RegulatoryAssessment,
  type RegulatorySuggestion,
  type RegulatoryChange,
  type LawEffect,
  type LawProduct,
  type RegulatoryLaw,
  type RegulatoryLaws,
  type RegulatorySearch,
  type RegulatoryRestriction,
  type RegulatoryRow,
  type ProductCard,
  type ProductCardTicket,
  type ProductCardView,
} from '../../shared/regulatory.js';
import { seesWholeArchive } from '../../shared/contractsArchive.js';
import { logAiCall } from './aiCosts.js';
import { requireUser } from './auth.js';
import { centralDb } from './central.js';
import { handle, HttpError, json } from './http.js';
import { logError } from './monitoring.js';
import { notify, type Recipient } from './notifications.js';
import { newsNotice, type CatalogueChange } from './regulatoryNews.js';
import { db } from './supabase.js';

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

function toSearchItem(raw: unknown): RegSearchItem {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    id: Number(r.id),
    substance: text(r.substance) ?? '',
    part: typeof r.part === 'string' ? r.part : '',
    status: text(r.status) ?? 'pending',
    note: text(r.note),
    source: text(r.source) ?? 'eu_catalogue',
    legalBasis: text(r.legalBasis),
    url: text(r.url),
    direct: r.direct === true,
  };
}

/** The Check tab: entries of the sources and our products that match a name, synonym, enova or CN code. */
export async function search(query: string): Promise<RegulatorySearch> {
  if (query.length < 2) return { query, items: [], products: [], updatedAt: null };
  const raw = await call<Record<string, unknown>>('regulatory_search', { p_q: query });
  return {
    query,
    items: Array.isArray(raw?.items) ? raw.items.map(toSearchItem) : [],
    products: Array.isArray(raw?.products)
      ? raw.products.map((p): RegSearchProduct => {
          const r = (p ?? {}) as Record<string, unknown>;
          return { ...toProductRegulatory(p), category: text(r.category), enovaCode: text(r.enovaCode), cnCode: text(r.cnCode) };
        })
      : [],
    updatedAt: text(raw?.updatedAt),
  };
}

// --- Claude's reading of a name the sources do not list directly (16.12.2026, Paweł: traders check any ingredient) ---

const env = (name: string) => process.env[name]?.trim() || undefined;
let client: Anthropic | null = null;

function claude(): Anthropic {
  if (!env('ANTHROPIC_API_KEY')) throw new HttpError(503, 'Asking Claude needs ANTHROPIC_API_KEY in the project variables. Tell your administrator.');
  const workspaceId = env('ANTHROPIC_WORKSPACE_ID');
  client ??= new Anthropic({ maxRetries: 1, timeout: 60_000, ...(workspaceId ? { defaultHeaders: { 'anthropic-workspace-id': workspaceId } } : {}) });
  return client;
}

// The rules follow Paweł's procedure "Procedura weryfikacji statusu novel food UE + PL" (16.12.2026).
const ASSESS_SYSTEM = `You help traders of Nutri Partners, a Polish B2B distributor of food, supplement and feed ingredients,
check whether an ingredient may be sold as food in Poland. You get the list of regulatory entries we keep (one per line:
id | substance | part | status | note | "scope: ..." with the source's description | "Poland only" when only Polish law
bans it) and a name a trader typed (English,
Polish, Latin, trade name, CAS or a product name).

Rules:
- Find the entries that describe the same species, substance or preparation (synonyms, Latin names, Polish names,
  trade names, CAS). Return their ids in matches with one short sentence why. Never invent ids.
- "scope" limits an entry: it applies only when the ingredient fits that description (e.g. "Calcium salts" with the
  scope "from eggshells" says nothing about ordinary calcium citrate). When you cannot tell, the status is pending and
  you say what to ask.
- The status depends on four things at once: species, part of the plant or organism, process (concentration, purity,
  synthetic or fermented) and use (food supplement or ordinary food). If the name leaves one of them open and the
  entries differ by it, the status is the worst of them and you say what decides it.
- status: forbidden when a matching entry is forbidden for that form; conditional when allowed only under conditions
  (e.g. food supplements only, maximum dose); allowed only when a matching entry says it is not novel or authorised for
  that part and use; not_applicable for ordinary commodities and additives outside novel food (sugar, milk powder,
  starch, E-number additives, standard vitamin and mineral forms); pending in every other case.
- No matching entry is not proof that it is allowed: then the status is pending (or not_applicable for ordinary
  commodities), and say that the sources do not list it. Any doubt moves the status towards not allowed, never towards
  allowed. High purity (>= 90%) of a single plant compound usually means a novel food.
- summary: 1-3 plain sentences in English for a trader, no legal jargon.
- askSupplier: up to 4 short questions for the supplier that would settle it (Latin name with author, part used, type
  and standardisation of the extract, process and solvent, synthetic or natural, intended use at the customer).
  Empty when the answer is already clear.`;

let compactCache: { at: number; lines: string } | null = null;

async function compactList(): Promise<string> {
  if (compactCache && Date.now() - compactCache.at < 10 * 60_000) return compactCache.lines;
  const lines = (await call<string>('regulatory_items_compact', {})) ?? '';
  compactCache = { at: Date.now(), lines };
  return lines;
}

const statusOf = (value: unknown): RegulatoryAssessment['status'] =>
  value === 'forbidden' || value === 'conditional' || value === 'allowed' || value === 'not_applicable' ? value : 'pending';

/** Claude's reading of an ingredient (Check's "Ask Claude", and the check on a BID BUY ticket in Purchase). */
export async function assess(query: string): Promise<RegulatoryAssessment> {
  if (query.length < 3) throw new HttpError(400, 'Type at least 3 characters.');
  const lines = await compactList();
  const byId = new Map(lines.split('\n').map(parseCompactLine).filter((i) => i !== null).map((i) => [i.id, i]));
  let answer: Record<string, unknown>;
  try {
    const message = await claude().beta.messages.create({
      model: env('REGULATORY_MODEL') ?? 'claude-haiku-5-5',
      max_tokens: 8000,
      output_config: { format: { type: 'json_schema', schema: ASSESSMENT_SCHEMA as unknown as Record<string, unknown> } },
      system: [
        { type: 'text', text: ASSESS_SYSTEM },
        { type: 'text', text: `Regulatory entries:\n${lines}`, cache_control: { type: 'ephemeral' } },
      ],
      messages: [{ role: 'user', content: `Ingredient to check: ${query}` }],
    });
    logAiCall('regulatory', message);
    const textOut = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    answer = JSON.parse(textOut) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    logError('regulatory.assess', error);
    throw new HttpError(502, 'Claude did not answer. Try again in a moment.');
  }
  const seen = new Set<number>();
  const items = (Array.isArray(answer.matches) ? answer.matches : [])
    .map((m) => (m ?? {}) as Record<string, unknown>)
    .map((m) => ({ item: byId.get(Number(m.id)), why: (text(m.why) ?? '').slice(0, 300) }))
    .filter((m): m is { item: NonNullable<typeof m.item>; why: string } => Boolean(m.item) && !seen.has(m.item!.id) && Boolean(seen.add(m.item!.id)))
    .slice(0, 10)
    .map(({ item, why }) => ({ ...item, source: item.source === 'pl_national' ? 'pl_national' : 'eu', legalBasis: null, url: null, direct: false, why }));
  return {
    query,
    status: statusOf(answer.status),
    summary: (text(answer.summary) ?? '').slice(0, 800),
    items,
    askSupplier: (Array.isArray(answer.askSupplier) ? answer.askSupplier : [])
      .map((q) => (text(q) ?? '').slice(0, 200))
      .filter(Boolean)
      .slice(0, 4),
  };
}

// --- Changes in the law (30.12.2026, Paweł: "Oceny i pilnowanie przepisów"; db/central/regulatory_laws.sql) ---

function toLawProduct(raw: unknown): LawProduct {
  const r = (raw ?? {}) as Record<string, unknown>;
  return { productId: Number(r.productId), product: text(r.product) ?? '', status: regStatus(r.status), sold12m: num(r.sold12m) ?? 0 };
}

export function toLaw(raw: unknown): RegulatoryLaw {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    id: String(r.id ?? ''),
    name: text(r.name) ?? String(r.id ?? ''),
    baseAct: String(r.baseAct ?? ''),
    title: text(r.title),
    date: text(r.date),
    effectiveFrom: text(r.effectiveFrom),
    url: text(r.url),
    summary: text(r.summary),
    substances: (Array.isArray(r.substances) ? r.substances : [])
      .map((s) => (s ?? {}) as Record<string, unknown>)
      .map((s) => ({ name: text(s.name) ?? '', effect: (text(s.effect) ?? 'other') as LawEffect }))
      .filter((s) => s.name),
    needsCheck: r.needsCheck === true,
    read: r.read === true,
    products: (Array.isArray(r.products) ? r.products : []).map(toLawProduct),
  };
}

/** The acts found by the weekly check, newest first; ready: false until the SQL is in the database. */
export async function laws(): Promise<RegulatoryLaws> {
  const { data, error } = await centralDb().schema('contracts_api').rpc('regulatory_laws', { p_limit: 100 });
  if (error) {
    if (error.code === 'PGRST202') return { ready: false, checkedAt: null, acts: [] };
    logError('regulatory.regulatory_laws', new Error(`regulatory_laws failed (${error.code ?? 'unknown'})`), { code: error.code });
    throw new HttpError(500, 'The central database did not answer. Try again in a moment.');
  }
  const r = (data ?? {}) as Record<string, unknown>;
  return { ready: true, checkedAt: text(r.checkedAt), acts: Array.isArray(r.acts) ? r.acts.map(toLaw) : [] };
}

/** The daily run: new acts and changes of the EU catalogue, once each, after our products were matched again. */
export async function sendRegulatoryNews(baseUrl: string): Promise<number> {
  if (!regulatoryOn()) return 0;
  const { data, error } = await centralDb().schema('contracts_api').rpc('regulatory_news');
  if (error) {
    if (error.code === 'PGRST202') return 0;
    throw new Error(`regulatory_news failed (${error.code ?? 'unknown'})`);
  }
  const r = (data ?? {}) as Record<string, unknown>;
  const acts = Array.isArray(r.acts) ? r.acts.map(toLaw) : [];
  const changes = (Array.isArray(r.changes) ? r.changes : []).map((raw): CatalogueChange => {
    const c = (raw ?? {}) as Record<string, unknown>;
    return { id: Number(c.id), name: text(c.name) ?? '', products: (Array.isArray(c.products) ? c.products : []).map(toLawProduct) };
  });
  if (!acts.length && !changes.length) return 0;
  const notice = newsNotice(acts, changes);
  let to: Recipient[] = [];
  if (notice) {
    const { data: profiles, error: profilesError } = await db().from('profiles').select('id, email, full_name, role, apps').is('deactivated_at', null);
    if (profilesError) throw profilesError;
    to = (profiles ?? [])
      .filter((p) => p.role === 'admin' || toApps(p.apps).includes('purchase'))
      .map((p) => ({ id: String(p.id), email: String(p.email ?? ''), name: (p.full_name as string | null)?.trim() || String(p.email ?? '') }));
  }
  // Remembered first: a failure here must not send the same e-mail every morning.
  const { error: sentError } = await centralDb().schema('contracts_api').rpc('regulatory_news_sent', { p_acts: acts.map((a) => a.id), p_changes: changes.map((c) => c.id) });
  if (sentError) throw new Error(`regulatory_news_sent failed (${sentError.code ?? 'unknown'})`);
  if (notice) await notify(baseUrl, { ...notice, to });
  return to.length;
}

const ids = (value: string | null) =>
  (value ?? '')
    .split(',')
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);

const strings = (value: unknown) => (typeof value === 'string' ? value : '');

/** The card of one product (/regulatory/products/:id, 17.12.2026). Contracts: all for whole-archive readers, else own. */
export async function productCard(id: number, profile: { email: string; role: 'admin' | 'user'; apps: readonly string[] }): Promise<ProductCardView> {
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Unknown product.');
  const { data, error } = await centralDb().schema('contracts_api').rpc('regulatory_product', {
    p_id: id,
    p_email: profile.email,
    p_all: seesWholeArchive(profile),
    p_tickets: profile.role === 'admin' || profile.apps.includes('purchase'),
  });
  if (error) {
    // PGRST202: db/central/regulatory_product_card.sql is not in the database yet.
    if (error.code === 'PGRST202') return { ready: false, card: null };
    logError('regulatory.regulatory_product', new Error(`regulatory_product failed (${error.code ?? 'unknown'})`), { code: error.code });
    throw new HttpError(500, 'The central database did not answer. Try again in a moment.');
  }
  if (!data) throw new HttpError(404, 'No such product.');
  const r = data as Record<string, unknown>;
  const card: ProductCard = {
    productId: Number(r.productId),
    product: text(r.product) ?? '',
    category: text(r.category),
    enovaCode: text(r.enovaCode),
    cnCode: text(r.cnCode),
    status: regStatus(r.status),
    note: text(r.note),
    checkedAt: text(r.checkedAt),
    items: (Array.isArray(r.items) ? r.items : []).map((raw) => {
      const i = (raw ?? {}) as Record<string, unknown>;
      const { id, substance, part, status, note, source, legalBasis, url } = toSearchItem(raw);
      return { id, substance, part, status, note, source, legalBasis, url, reason: text(i.reason) };
    }),
    contracts: (Array.isArray(r.contracts) ? r.contracts : []).map((raw) => {
      const c = (raw ?? {}) as Record<string, unknown>;
      return {
        id: strings(c.id),
        inHub: c.inHub === true,
        type: strings(c.type) || 'S',
        status: text(c.status),
        date: text(c.date),
        quantityKg: num(c.quantityKg === null || c.quantityKg === undefined ? null : Number(c.quantityKg)),
        company: text(c.company),
        trader: text(c.trader),
      };
    }).filter((c) => c.id),
    otherContracts: num(Number(r.otherContracts)) ?? 0,
    reasons: (Array.isArray(r.reasons) ? r.reasons : []).map((raw) => {
      const x = (raw ?? {}) as Record<string, unknown>;
      return { contractId: strings(x.contractId), owner: text(x.owner), date: text(x.date), reason: strings(x.reason).trim() };
    }).filter((x) => x.contractId && x.reason),
    history: (Array.isArray(r.history) ? r.history : []).map((raw) => {
      const h = (raw ?? {}) as Record<string, unknown>;
      return {
        status: regStatus(h.status),
        previousStatus: h.previousStatus ? regStatus(h.previousStatus) : null,
        items: Array.isArray(h.items) ? h.items.map(item) : [],
        note: text(h.note),
        at: strings(h.at),
      };
    }).filter((h) => h.at),
    tickets: Array.isArray(r.tickets)
      ? r.tickets.map((raw) => {
          const t = (raw ?? {}) as Record<string, unknown>;
          const check = text(t.check);
          return {
            id: Number(t.id),
            stage: (t.stage === 'sourcing' || t.stage === 'offered' ? t.stage : 'new') as ProductCardTicket['stage'],
            createdAt: text(t.createdAt),
            customer: text(t.customer),
            quantityKg: num(t.quantityKg === null || t.quantityKg === undefined ? null : Number(t.quantityKg)),
            check: check ? statusOf(check) : null,
          };
        }).filter((t) => Number.isInteger(t.id) && t.id > 0)
      : null,
  };
  return { ready: true, card };
}

export function regulatoryGet(request: Request): Promise<Response> {
  return handle(async () => {
    const profile = await requireRegulatory(request);
    const params = new URL(request.url).searchParams;
    switch (params.get('view') ?? 'board') {
      case 'product':
        return json(await productCard(Number(params.get('id')), profile));
      case 'suggest':
        return json(await suggestDetails(cleanQuery(params.get('q'))));
      case 'products':
        return json({ products: await productStatuses(ids(params.get('ids'))) });
      case 'search':
        return json(await search(cleanQuery(params.get('q'))));
      case 'assess':
        return json(await assess(cleanQuery(params.get('q'))));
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
      case 'laws':
        return json(await laws());
      case 'restrictions': {
        const rows = await call<Record<string, unknown>[]>('regulatory_restrictions', {});
        const restrictions: RegulatoryRestriction[] = (rows ?? []).map((r) => ({
          id: Number(r.id),
          substance: String(r.substance ?? ''),
          status: String(r.status ?? ''),
          note: text(r.note),
          legalBasis: text(r.legalBasis),
          source: text(r.source) ?? 'manual',
          url: text(r.url),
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

// --- Suggested details for a BID BUY ticket (17.12.2026, Paweł: point 2 of the improvements) ---

const SUGGEST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['latinName', 'plantPart', 'standardisation', 'note'],
  properties: {
    latinName: { type: 'string' },
    plantPart: { type: 'string' },
    standardisation: { type: 'string' },
    note: { type: 'string' },
  },
} as const;

const SUGGEST_SYSTEM = `You help the Purchase Manager of Nutri Partners, a Polish B2B distributor of food, supplement and feed
ingredients, fill in the details of a buy request before asking suppliers. From the product name a trader typed, give:
- latinName: the botanical or biological Latin name of the species (genus and species, no author), or the chemical
  name for a single substance (e.g. "L-carnitine tartrate"). Empty when you cannot tell.
- plantPart: the part of the plant or organism usually traded under that name (root, leaf, fruit body, mycelium,
  seed...). Empty for single substances or when the name does not say and there is no usual part.
- standardisation: the standardisation or form the name states (e.g. "10:1 extract", "5% withanolides", "powder").
  Only what the name says; empty otherwise.
- note: one short sentence for the Purchase Manager on what to confirm with the supplier (e.g. which part, which
  species when several are sold under the name). Empty when nothing is unclear.
Never invent: when the name is ambiguous, leave the field empty and say so in the note.`;

/** Claude's guess of the Latin name, part and standardisation from a product name; the person checks and saves it. */
export async function suggestDetails(product: string): Promise<RegulatorySuggestion> {
  const name = product.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (name.length < 3) throw new HttpError(400, 'The product name is too short to suggest anything.');
  let answer: Record<string, unknown>;
  try {
    const message = await claude().beta.messages.create({
      model: env('REGULATORY_MODEL') ?? 'claude-haiku-5-5',
      max_tokens: 4000,
      output_config: { format: { type: 'json_schema', schema: SUGGEST_SCHEMA as unknown as Record<string, unknown> } },
      system: SUGGEST_SYSTEM,
      messages: [{ role: 'user', content: `Product name: ${name}` }],
    });
    logAiCall('regulatory', message);
    const textOut = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    answer = JSON.parse(textOut) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    logError('regulatory.suggest', error);
    throw new HttpError(502, 'Claude did not answer. Try again in a moment.');
  }
  const field = (value: unknown, max: number) => (text(value) ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  return {
    latinName: field(answer.latinName, 200),
    plantPart: field(answer.plantPart, 200),
    standardisation: field(answer.standardisation, 300),
    note: field(answer.note, 300),
  };
}
