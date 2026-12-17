// Purchase Manager (/purchase, people with the `purchase` app): reviewing products AI proposed and bid sell
// proposals. Served by api/admin/users.ts with ?resource=purchase, because the Hobby plan allows 12 functions and
// all are used. The API is described in shared/purchaseApi.ts.
//
// The data is in the central database (Supabase nutri-central-db), not in the hub's user database. The server calls
// only the functions of its schema purchase_api (db/central/purchase_api.sql) with that project's secret key:
// CENTRAL_DB_URL and CENTRAL_DB_SECRET_KEY. Every decision is saved with the e-mail of the person who made it.

import {
  BULK_MIN_CONFIDENCE,
  OFFER_SEARCH_MIN,
  PROPOSALS_PAGE_SIZE,
  PurchaseInputError,
  REVIEW_PAGE_SIZE,
  proposalStatus,
  purchaseAction,
  nbpEurRates,
  reviewFilters,
  type BidRefresh,
  type NbpRates,
  type ProposalPage,
  type PurchaseAction,
  type ReviewSummary,
} from '../../shared/purchaseApi.js';
import { requireApp, type AppUser } from './auth.js';
import { notifyBoardChange } from './bidNotices.js';
import { resolveTodos } from './notifications.js';
import { cardSubject } from '../../shared/bidNotices.js';
import { centralDb } from './central.js';
import { appUrl, HttpError, handle, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { assess, productStatuses, regulatoryOn, suggestDetails } from './regulatory.js';
import { ticketQuery, type TicketRegulatory, type TicketRegulatoryView } from '../../shared/regulatory.js';
import { purchaseMessage } from '../../shared/purchaseMessages.js';
import { ticketId, type BidBoard, type BoardHistoryEntry, type TicketCheckStatus } from '../../shared/bidBoard.js';
import type { Proposal } from '../../shared/purchaseApi.js';

export const isPurchaseRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'purchase';

/**
 * Calls a function of purchase_api. The functions raise exceptions with a message meant for the person (P0001, e.g.
 * "the item is already closed"), which go back as 409; anything else is logged and reported as a server error.
 */
async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await centralDb().schema('purchase_api').rpc(fn, args);
  if (!error) return data as T;
  if (error.code === 'P0001') throw new HttpError(409, purchaseMessage(error.message));
  // PGRST106/PGRST202: the schema is not exposed in the Data API, or the SQL has not been run yet.
  logError(`purchase.${fn}`, new Error(`purchase_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
  throw new HttpError(
    error.code?.startsWith('PGRST') ? 503 : 500,
    error.code?.startsWith('PGRST')
      ? 'The central database is not ready for Purchase Manager yet (purchase_api). Tell your administrator.'
      : 'The central database did not answer. Try again in a moment.',
  );
}

/** The header numbers, plus how many items each category has open (one count per category, in parallel). */
async function reviewSummary(): Promise<ReviewSummary> {
  const summary = await call<Omit<ReviewSummary, 'openByCategory'>>('product_review_summary', {});
  const counts = await Promise.all(
    summary.categories.map(async (category) => {
      const page = await call<{ total: number }>('product_review_list', { p_category: category, p_limit: 1 });
      return [category, Number(page.total)] as const;
    }),
  );
  return { ...summary, openByCategory: Object.fromEntries(counts.filter(([, total]) => total > 0)) };
}

export function purchaseGet(request: Request): Promise<Response> {
  return handle(async () => {
    const person = await requireApp(request, 'purchase');
    const params = new URL(request.url).searchParams;
    switch (params.get('view')) {
      case 'summary':
        return json(await reviewSummary());
      case 'review': {
        const f = reviewFilters(params);
        return json(
          await call('product_review_list', {
            p_type: f.type,
            p_category: f.category,
            p_max_confidence: f.maxConfidence,
            p_with_offers: f.withOffers,
            p_q: f.q,
            p_limit: REVIEW_PAGE_SIZE,
            p_offset: (f.page - 1) * REVIEW_PAGE_SIZE,
          }),
        );
      }
      case 'nbpRates':
        return json({ rates: await nbpRates() });
      case 'lastDecision':
        return json({ last: await call('review_last_decision', { p_by: person.email }) });
      case 'search': {
        const q = params.get('q')?.trim().slice(0, 100) ?? '';
        if (q.length < 2) return json({ products: [] });
        return json({ products: await call('search_products', { p_q: q, p_limit: 10 }) });
      }
      case 'offerSearch': {
        const proposal = Number.parseInt(params.get('proposal') ?? '', 10);
        if (!(proposal > 0)) throw new HttpError(400, 'Proposal is missing.');
        const q = params.get('q')?.trim().replace(/\s+/g, ' ').slice(0, 100) ?? '';
        if (q.length < OFFER_SEARCH_MIN) return json({ q, total: 0, offers: [], contractsTotal: 0, contracts: [] });
        return json(await call('offer_search', { p_proposal_id: proposal, p_q: q, p_limit: 50 }));
      }
      case 'board': {
        // The BID BUY board (db/central/bid_board.sql): open cards and the last 30 days of Won and Lost; the list of
        // tickets asks for a year (days=365, the most bid_board gives), so closed tickets stay findable there.
        const q = params.get('q')?.trim().replace(/\s+/g, ' ').slice(0, 100) ?? '';
        const days = Math.min(365, Math.max(1, Number.parseInt(params.get('days') ?? '30', 10) || 30));
        return json(await withChecks(await call<BidBoard>('bid_board', { p_q: q || null, p_days: days })));
      }
      case 'card': {
        // One full card for the board's panel and the card's link: the list searched by the ticket, which only that
        // card carries (core.bid_proposal_matches), so no second copy of the card's query in SQL.
        const proposal = Number.parseInt(params.get('proposal') ?? '', 10);
        if (!(proposal > 0)) throw new HttpError(400, 'Card is missing.');
        const card = await cardOf(proposal);
        if (!card) return json({ card: null });
        const [status] = card.productId ? await productStatuses([card.productId]) : [];
        return json({ card: { ...card, regulatory: status ?? null } satisfies Proposal });
      }
      case 'regulatory': {
        const proposal = Number.parseInt(params.get('proposal') ?? '', 10);
        if (!(proposal > 0)) throw new HttpError(400, 'Card is missing.');
        return json(await ticketRegulatory(proposal));
      }
      case 'regulatorySuggest': {
        // "Suggest" on the ticket (17.12.2026): Claude's guess from the card's product name; nothing is saved.
        const proposal = Number.parseInt(params.get('proposal') ?? '', 10);
        if (!(proposal > 0)) throw new HttpError(400, 'Card is missing.');
        if (!regulatoryOn()) throw new HttpError(404, 'Regulatory status is not available yet.');
        const card = await cardOf(proposal);
        if (!card) throw new HttpError(404, `${ticketId(proposal)} was not found.`);
        return json(await suggestDetails(card.product));
      }
      case 'history': {
        const proposal = Number.parseInt(params.get('proposal') ?? '', 10);
        if (!(proposal > 0)) throw new HttpError(400, 'Card is missing.');
        return json({ history: await call<BoardHistoryEntry[]>('bid_proposal_history', { p_id: proposal }) });
      }
      case 'proposals': {
        const status = params.get('status');
        const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
        // The search over all cards (db/central/bid_search_cards.sql); sent only when there is one, so the list keeps
        // working on a database without that file.
        const q = params.get('q')?.trim().replace(/\s+/g, ' ').slice(0, 100) ?? '';
        const list = await call<ProposalPage>('bid_proposal_list', {
          p_status: status === 'all' ? null : (proposalStatus(status) ?? 'pending_review'),
          p_limit: PROPOSALS_PAGE_SIZE,
          p_offset: (page - 1) * PROPOSALS_PAGE_SIZE,
          ...(q ? { p_q: q } : {}),
        });
        // Regulatory status of each card's product (novel food, 11.12.2026): a badge and a warning on the card.
        const statuses = await productStatuses((list?.items ?? []).flatMap((p) => (p.productId ? [p.productId] : [])));
        const byId = new Map(statuses.map((s) => [s.productId, s]));
        return json({ ...list, items: (list?.items ?? []).map((p) => ({ ...p, regulatory: (p.productId && byId.get(p.productId)) || null })) });
      }
      default:
        throw new HttpError(400, 'Unknown view.');
    }
  });
}

let nbpCache: { at: number; rates: NbpRates | null } | null = null;
const NBP_TABLE = 'https://api.nbp.pl/api/exchangerates/tables/A/?format=json';

/**
 * Today's NBP mid rates (table A, the latest one published) as EUR for one unit of each currency, for the extra EUR
 * price next to offers in other currencies. Kept for an hour; null when NBP does not answer (the screen then shows
 * only the original price).
 */
async function nbpRates(): Promise<NbpRates | null> {
  if (nbpCache && Date.now() - nbpCache.at < 3_600_000) return nbpCache.rates;
  try {
    const response = await fetch(NBP_TABLE, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`NBP answered ${response.status}`);
    const rates = nbpEurRates(await response.json());
    if (!rates) throw new Error('NBP table A without EUR');
    nbpCache = { at: Date.now(), rates };
    return rates;
  } catch (error) {
    logError('purchase.nbpRates', error);
    return nbpCache?.rates ?? null;
  }
}

/** The message of bid_refresh_begin (db/central/bid_refresh.sql) when the button was pressed less than a minute ago. */
const RECENTLY_CHECKED = /checked less than a minute ago/i;

/**
 * "Check Apex Bid now": asks n8n to read Apex Bid right away instead of waiting for the hourly run, then to work the
 * cards out again. The central database hands out a one-time token and the address of the n8n webhook
 * (db/central/bid_refresh.sql); n8n runs only for a token it finds there, so the address alone starts nothing.
 */
async function refreshBids(by: string): Promise<BidRefresh> {
  let begun: { token: string; url: string };
  try {
    begun = await call<{ token: string; url: string }>('bid_refresh_begin', { p_by: by });
  } catch (error) {
    // Someone pressed the button less than a minute ago (the database allows one check a minute): the cards are
    // already fresh, so the screen just shows them again instead of an error.
    if (error instanceof HttpError && error.status === 409 && RECENTLY_CHECKED.test(error.message)) {
      return { new: 0, expired: 0, checkedAt: new Date().toISOString(), recent: true };
    }
    throw error;
  }
  const { token, url } = begun;
  const failed = new HttpError(502, 'Apex Bid could not be checked right now. Try again in a moment.');
  let answer: { result?: { manual?: boolean; cards?: { new?: number; expired?: number }; checkedAt?: string } };
  try {
    if (!url.startsWith('https://')) throw new Error('the webhook address is not https');
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) throw new Error(`n8n answered ${response.status}`);
    answer = (await response.json()) as typeof answer;
  } catch (error) {
    logError('purchase.refreshBids', error);
    throw failed;
  }
  const result = answer.result;
  if (!result?.manual) {
    logError('purchase.refreshBids', new Error('n8n did not confirm the refresh'));
    throw failed;
  }
  return { new: Number(result.cards?.new ?? 0), expired: Number(result.cards?.expired ?? 0), checkedAt: result.checkedAt ?? new Date().toISOString() };
}

/**
 * The tickets' regulatory checks for the badges on the board and in the list (db/central/bid_board_regulatory.sql).
 * The board never fails because of them: before that SQL is run, or when the call fails, the cards come without.
 */
async function withChecks(board: BidBoard): Promise<BidBoard> {
  const ids = (board?.items ?? []).map((c) => c.id);
  if (!ids.length) return board;
  const { data, error } = await centralDb().schema('purchase_api').rpc('bid_regulatory_statuses', { p_ids: ids });
  if (error) {
    if (error.code !== 'PGRST202') logError('purchase.bid_regulatory_statuses', new Error(`failed (${error.code ?? 'unknown'})`), { code: error.code });
    return board;
  }
  const byId = new Map((Array.isArray(data) ? data : []).map((r: { id: number; status: TicketCheckStatus | null }) => [Number(r.id), r.status]));
  return { ...board, items: board.items.map((c) => (byId.has(c.id) ? { ...c, regulatory: { status: byId.get(c.id) ?? null } } : c)) };
}

/** One full card (the list searched by its ticket, see view=card), or null. */
async function cardOf(proposal: number): Promise<Proposal | null> {
  const list = await call<ProposalPage>('bid_proposal_list', { p_status: null, p_limit: 5, p_offset: 0, p_q: ticketId(proposal) });
  return (list?.items ?? []).find((p) => p.id === proposal) ?? null;
}

/**
 * The ticket's regulatory details (db/central/bid_board_regulatory.sql). Before that SQL is run the section says so
 * instead of failing the whole card (PGRST202: the function does not exist yet).
 */
async function ticketRegulatory(proposal: number): Promise<TicketRegulatoryView> {
  const { data, error } = await centralDb().schema('purchase_api').rpc('bid_regulatory', { p_id: proposal });
  if (error?.code === 'PGRST202') return { ready: false, regulatory: null };
  if (error) {
    logError('purchase.bid_regulatory', new Error(`purchase_api.bid_regulatory failed (${error.code ?? 'unknown'})`), { code: error.code });
    throw new HttpError(500, 'The central database did not answer. Try again in a moment.');
  }
  return { ready: true, regulatory: (data as TicketRegulatory | null) ?? null };
}

/**
 * Saves the ticket's Latin name, part and standardisation and checks exactly that form with Claude against the
 * sources of Regulatory status. The details are saved even when the check cannot run (status null: "Not checked").
 */
async function saveTicketRegulatory(action: Extract<PurchaseAction, { action: 'regulatory' }>, by: string): Promise<unknown> {
  const card = await cardOf(action.proposalId);
  if (!card) throw new HttpError(404, `${ticketId(action.proposalId)} was not found.`);
  const details = { latinName: action.latinName, plantPart: action.plantPart ?? null, standardisation: action.standardisation ?? null };
  let check: Awaited<ReturnType<typeof assess>> | null = null;
  if (regulatoryOn()) {
    try {
      check = await assess(ticketQuery(card.product, details));
    } catch (error) {
      // assess() already logged Claude's failure; the details still count.
      if (!(error instanceof HttpError)) logError('purchase.regulatory_check', error);
    }
  }
  const saved = await call<TicketRegulatory>('bid_regulatory_save', {
    p_id: action.proposalId,
    p_by: by,
    p_latin: details.latinName,
    p_part: details.plantPart,
    p_std: details.standardisation,
    p_status: check?.status ?? null,
    p_summary: check?.summary ?? null,
    p_ask: check?.askSupplier ?? [],
    p_matches: check?.items ?? [],
  });
  return { ...saved, checked: check !== null };
}

function run(action: PurchaseAction, by: string): Promise<unknown> {
  switch (action.action) {
    case 'approve':
      return call('review_approve', { p_item_id: action.itemId, p_by: by, p_name: action.name ?? null, p_category: action.category ?? null });
    case 'merge':
      return call('review_merge', { p_item_id: action.itemId, p_target_id: action.targetId, p_by: by });
    case 'notProduct':
      return call('review_not_product', { p_item_id: action.itemId, p_by: by });
    case 'remap':
      return call('review_remap', { p_item_id: action.itemId, p_target_id: action.targetId, p_by: by });
    case 'approveBulk':
      return call('review_approve_bulk', { p_item_ids: action.itemIds, p_by: by, p_min_confidence: BULK_MIN_CONFIDENCE });
    case 'undo':
      return call('review_undo_last', { p_by: by });
    case 'rejectOption':
      return call('bid_option_reject', { p_option_id: action.optionId, p_by: by });
    case 'restoreOption':
      return call('bid_option_restore', { p_rejection_id: action.rejectionId, p_by: by });
    case 'chooseOffer':
      return call('bid_proposal_choose_offer', { p_id: action.proposalId, p_offer_id: action.offerId, p_by: by, p_note: action.note ?? null });
    case 'assignOffer':
      return call('offer_assign_product', { p_proposal_id: action.proposalId, p_offer_id: action.offerId, p_by: by });
    case 'refreshBids':
      return refreshBids(by);
    case 'move':
      return call('bid_proposal_move', {
        p_id: action.proposalId,
        p_stage: action.stage,
        p_by: by,
        p_option_id: action.optionId ?? null,
        p_lost_reason: action.lostReason ?? null,
        p_note: action.note ?? null,
      });
    case 'regulatory':
      return saveTicketRegulatory(action, by);
    case 'note':
      return call('bid_proposal_note', { p_id: action.proposalId, p_by: by, p_note: action.note });
    case 'decide':
      return call('bid_proposal_decide', {
        p_id: action.proposalId,
        p_status: action.status,
        p_by: by,
        p_option_id: action.optionId ?? null,
        p_note: action.note ?? null,
      });
  }
}

export function purchasePost(request: Request): Promise<Response> {
  return handle(async () => {
    const person = await requireApp(request, 'purchase');
    let action: PurchaseAction;
    try {
      action = purchaseAction(await readJson(request));
    } catch (error) {
      if (error instanceof PurchaseInputError) throw new HttpError(400, error.message);
      throw error;
    }
    const result = await run(action, person.email);
    await afterBoardChange(appUrl(request), person, action, result);
    return json({ result });
  });
}

/**
 * After a card moved or got a note (B7, shared/bidNotices.ts): the owners of the queue hear about someone else's
 * change, and a move closes the open to-dos about the card (new card, overdue, maybe sold). Never fails the request.
 */
async function afterBoardChange(baseUrl: string, person: AppUser, action: PurchaseAction, result: unknown): Promise<void> {
  if (action.action !== 'move' && action.action !== 'note' && action.action !== 'decide') return;
  if ((result as { unchanged?: boolean } | null)?.unchanged) return;
  const ticket = ticketId(action.proposalId);
  const by = { name: person.name?.trim() || person.email };
  if (action.action !== 'note') await resolveTodos(cardSubject(ticket), by);
  if (action.action === 'decide') return;
  await notifyBoardChange(baseUrl, person, { ticket, to: action.action === 'move' ? action.stage : null, note: action.note ?? null });
}
