import { AlertTriangle, GripVertical, Search, StickyNote, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BID_STAGES,
  LOST_REASON_NAMES,
  PICKABLE_LOST_REASONS,
  STAGE_HINTS,
  STAGE_NAMES,
  filterCards,
  isOverdue,
  moveNeeds,
  parseTicket,
  salesReps,
  sortColumn,
  ticketId,
  ticketLine,
  timeInStage,
  type BidBoard,
  type BidStage,
  type BoardCard,
  type BoardHistoryEntry,
  type LostReason,
} from '../../../shared/bidBoard.ts';
import type { Proposal, PurchaseAction } from '../../../shared/purchaseApi.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useFocusTrap } from '../../lib/focusTrap';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { CheckApexBid } from './CheckApexBid';
import { PURCHASE_API, kg, money, offersText } from './format';
import { ProposalCard } from './ProposalCard';
import { TicketCheckPill, TicketRegulatorySection } from './TicketRegulatory';
import { ActionsMenu } from '../../components/ActionsMenu';
import { CopyCardLink, Pager, Pill, TicketCopy } from './ui';
import { useCopyCardLink } from './copyLink';

const field =
  'min-h-11 rounded-lg border border-gray-200 bg-white px-3 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#CC1F1F] focus:border-transparent';

/** Saves an action of the Purchase Manager; false (and a toast) when the database refused it. */
function usePost() {
  const toast = useToast();
  return async (action: PurchaseAction, done?: string): Promise<boolean> => {
    try {
      await api(PURCHASE_API, { method: 'POST', body: action });
      if (done) toast.success(done);
      return true;
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
      return false;
    }
  };
}

/** The coloured top edge of each column, so the columns stand out from the page background (Paweł, 15.12.2026). */
const COLUMN_ACCENT: Record<BidStage, string> = {
  new: 'border-t-sky-500',
  sourcing: 'border-t-amber-500',
  offered: 'border-t-violet-500',
  won: 'border-t-emerald-500',
  lost: 'border-t-gray-400',
};

/** "Move to" on a card: every column except its own. */
function MoveTo({ card, onMove, className = '' }: { card: BoardCard; onMove: (to: BidStage) => void; className?: string }) {
  return (
    <select
      value=""
      aria-label={`Move ${card.ticket} to`}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const to = e.target.value as BidStage;
        if (to) onMove(to);
      }}
      className={`${field} min-h-11 cursor-pointer py-0 text-xs sm:min-h-7 sm:px-2 ${className}`}
    >
      <option value="">Move to…</option>
      {BID_STAGES.filter((s) => s !== card.stage).map((s) => (
        <option key={s} value={s}>
          {STAGE_NAMES[s]}
        </option>
      ))}
    </select>
  );
}

function TicketCard({
  card,
  now,
  onOpen,
  onMove,
  onDragStart,
  onDragEnd,
  dragging,
}: {
  card: BoardCard;
  now: number;
  onOpen: () => void;
  onMove: (to: BidStage) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  dragging: boolean;
}) {
  const overdue = isOverdue(card, now);
  const request = [card.salesRep, kg(card.requestedKg), [card.requestedIncoterms, card.requestedLocation].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  return (
    <li
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', String(card.id));
        e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button, select, a')) onOpen();
      }}
      data-ticket={card.ticket}
      className={`group cursor-pointer rounded-xl border bg-white p-3 shadow-sm transition hover:border-gray-300 ${
        overdue ? 'border-red-200' : 'border-gray-100'
      } ${dragging ? 'opacity-40' : ''}`}
    >
      <div className="flex items-center justify-between gap-1">
        <TicketCopy ticket={card.ticket} line={ticketLine(card)} />
        <GripVertical className="hidden h-4 w-4 text-gray-300 group-hover:text-gray-400 lg:block" aria-hidden />
      </div>
      <button type="button" onClick={onOpen} className="mt-0.5 block w-full text-left">
        <span className="block font-semibold text-gray-900 [overflow-wrap:anywhere]">{card.product}</span>
        {request && <span className="mt-0.5 block text-xs text-gray-500 [overflow-wrap:anywhere]">{request}</span>}
        {card.customer && <span className="block text-xs text-gray-500 [overflow-wrap:anywhere]">{card.customer}</span>}
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Pill tone={overdue ? 'red' : 'gray'} title={`In ${STAGE_NAMES[card.stage]} since ${formatDateTime(card.stageChangedAt)}`}>
          {overdue ? `overdue · ${timeInStage(card, now)}` : timeInStage(card, now)}
        </Pill>
        {card.chosen ? (
          <Pill tone="green" title={card.chosen.supplier ?? undefined}>
            {money(card.chosen)}
          </Pill>
        ) : (
          (card.stage === 'new' || card.stage === 'sourcing') && (
            <Pill tone={card.optionsCount ? 'blue' : 'red'}>{card.optionsCount ? offersText(card.optionsCount) : 'no offers yet'}</Pill>
          )
        )}
        {card.sold && <Pill tone="green">{card.sold === 'certain' ? 'Sold in Apex Bid' : 'Probably sold'}</Pill>}
        {card.regulatory && <TicketCheckPill status={card.regulatory.status} />}
        {card.stage === 'lost' && card.lostReason && <Pill tone={card.lostReason === 'archived' ? 'gray' : 'red'}>{LOST_REASON_NAMES[card.lostReason]}</Pill>}
        {card.notes > 0 && (
          <Pill title={`${card.notes} ${card.notes === 1 ? 'note' : 'notes'}`}>
            <StickyNote className="mr-0.5 inline h-3 w-3" aria-hidden />
            {card.notes}
          </Pill>
        )}
      </div>
      <div className="mt-2 flex justify-end">
        <MoveTo card={card} onMove={onMove} />
      </div>
    </li>
  );
}

/** The offer part of a ticket: the chosen offer, or how many offers the card has while it is still open. */
function OfferPill({ card }: { card: BoardCard }) {
  if (card.chosen) {
    return (
      <Pill tone="green" title={card.chosen.supplier ?? undefined}>
        {money(card.chosen)}
      </Pill>
    );
  }
  if (card.stage !== 'new' && card.stage !== 'sourcing') return null;
  return <Pill tone={card.optionsCount ? 'blue' : 'red'}>{card.optionsCount ? offersText(card.optionsCount) : 'no offers yet'}</Pill>;
}

const STAGE_TONE: Record<BidStage, 'blue' | 'amber' | 'green' | 'red' | 'gray'> = {
  new: 'blue',
  sourcing: 'amber',
  offered: 'blue',
  won: 'green',
  lost: 'red',
};

/** One ticket in the list (16.12.2026, Paweł: the list shows the board's tickets, not the old proposal statuses). */
function TicketRow({ card, now, onOpen, onMove }: { card: BoardCard; now: number; onOpen: () => void; onMove: (to: BidStage) => void }) {
  const overdue = isOverdue(card, now);
  const request = [kg(card.requestedKg), [card.requestedIncoterms, card.requestedLocation].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  return (
    <li
      data-ticket={card.ticket}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button, select, a')) onOpen();
      }}
      className={`cursor-pointer border-b border-gray-100 px-3 py-3 last:border-b-0 hover:bg-gray-50 xl:grid xl:grid-cols-[6.5rem_minmax(0,2fr)_minmax(0,1fr)_6.5rem_7rem_minmax(11.5rem,1fr)_8rem] xl:items-center xl:gap-3 ${
        overdue ? 'bg-red-50/40' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 xl:block">
        <TicketCopy ticket={card.ticket} line={ticketLine(card)} />
        <span className="xl:hidden">
          <Pill tone={STAGE_TONE[card.stage]}>{STAGE_NAMES[card.stage]}</Pill>
        </span>
      </div>
      <button type="button" onClick={onOpen} className="mt-1 block min-w-0 text-left xl:mt-0">
        <span className="block font-semibold text-gray-900 [overflow-wrap:anywhere]">{card.product}</span>
        {(card.customer || request) && (
          <span className="block text-xs text-gray-500 [overflow-wrap:anywhere]">{[card.customer, request].filter(Boolean).join(' · ')}</span>
        )}
      </button>
      <p className="mt-1 text-sm text-gray-700 [overflow-wrap:anywhere] xl:mt-0">{card.salesRep ?? '—'}</p>
      <p className="hidden xl:block">
        <Pill tone={STAGE_TONE[card.stage]}>{STAGE_NAMES[card.stage]}</Pill>
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5 xl:mt-0">
        <Pill tone={overdue ? 'red' : 'gray'} title={`In ${STAGE_NAMES[card.stage]} since ${formatDateTime(card.stageChangedAt)}`}>
          {overdue ? `overdue · ${timeInStage(card, now)}` : timeInStage(card, now)}
        </Pill>
      </div>
      <div className="mt-1 flex flex-wrap gap-1.5 xl:mt-0">
        <OfferPill card={card} />
        {card.sold && <Pill tone="green">{card.sold === 'certain' ? 'Sold in Apex Bid' : 'Probably sold'}</Pill>}
        {card.regulatory && <TicketCheckPill status={card.regulatory.status} />}
        {card.stage === 'lost' && card.lostReason && <Pill tone={card.lostReason === 'archived' ? 'gray' : 'red'}>{LOST_REASON_NAMES[card.lostReason]}</Pill>}
        {card.notes > 0 && (
          <Pill title={`${card.notes} ${card.notes === 1 ? 'note' : 'notes'}`}>
            <StickyNote className="mr-0.5 inline h-3 w-3" aria-hidden />
            {card.notes}
          </Pill>
        )}
      </div>
      <div className="mt-2 flex justify-end xl:mt-0">
        <MoveTo card={card} onMove={onMove} />
      </div>
    </li>
  );
}

const LIST_PAGE = 50;
type ListStage = BidStage | 'all';

/** Asks why a card is lost. The reason is optional (Paweł, 16.12.2026); "Other" needs a note. */
function LostDialog({ card, onClose, onSave }: { card: BoardCard; onClose: () => void; onSave: (reason: LostReason | null, note: string) => Promise<boolean> }) {
  const [reason, setReason] = useState<LostReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = reason !== 'other' || note.trim() !== '';
  const save = async () => {
    setBusy(true);
    const ok = await onSave(reason, note.trim());
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title={`Close ${card.ticket} as lost`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" className="min-h-11" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" className="min-h-11" isLoading={busy} disabled={!ready} onClick={() => void save()}>
            Move to Lost
          </Button>
        </>
      }
    >
      <p className="text-gray-900">{card.product}</p>
      <fieldset className="mt-3">
        <legend className="text-xs font-medium text-gray-500">Why? (optional)</legend>
        <div className="mt-1 grid gap-1 sm:grid-cols-2">
          {PICKABLE_LOST_REASONS.map((r) => (
            <label key={r} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-gray-50 sm:min-h-9">
              <input type="radio" name="lost-reason" className="h-4 w-4 accent-[#CC1F1F]" checked={reason === r} onChange={() => setReason(r)} onClick={() => reason === r && setReason(null)} />
              {LOST_REASON_NAMES[r]}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="mt-3 block">
        <span className="text-xs font-medium text-gray-500">{reason === 'other' ? 'Note (required)' : 'Note (optional)'}</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} className={`${field} mt-1 w-full py-2`} />
      </label>
    </Dialog>
  );
}

function historyLine(e: BoardHistoryEntry): string {
  if (e.kind === 'note') return 'Note';
  const to = e.toStage ? STAGE_NAMES[e.toStage] : '';
  const reason = e.lostReason ? ` (${LOST_REASON_NAMES[e.lostReason]})` : '';
  return e.fromStage ? `${STAGE_NAMES[e.fromStage]} → ${to}${reason}` : `Created in ${to}${reason}`;
}

/** History and notes of a card, newest first, with a box for a new note. */
function History({ proposalId, version, onNote }: { proposalId: number; version: number; onNote: () => void }) {
  const { data, error, reload } = useApi<{ history: BoardHistoryEntry[] }>(`${PURCHASE_API}&view=history&proposal=${proposalId}&v=${version}`);
  const post = usePost();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!note.trim()) return;
    setBusy(true);
    if (await post({ action: 'note', proposalId, note: note.trim() }, 'Note added')) {
      setNote('');
      reload();
      onNote();
    }
    setBusy(false);
  };
  return (
    <section className="mt-6 border-t border-gray-100 pt-4" aria-label="History and notes">
      <h3 className="text-sm font-semibold text-gray-900">History and notes</h3>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Add a note: what the supplier said, what the trader asked…"
          aria-label="New note"
          maxLength={2000}
          rows={2}
          className={`${field} flex-1 py-2`}
        />
        <Button className="min-h-11 sm:self-start" isLoading={busy} disabled={!note.trim()} onClick={() => void add()}>
          Add note
        </Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && data.history.length === 0 && <p className="mt-2 text-sm text-gray-500">Nothing yet. Moves on the board and notes show up here.</p>}
      <ol className="mt-3 space-y-2">
        {data?.history.map((e) => (
          <li key={e.id} className={`rounded-lg px-3 py-2 text-sm ${e.kind === 'note' ? 'bg-amber-50' : 'bg-gray-50'}`}>
            <p className="font-medium text-gray-900">{historyLine(e)}</p>
            {e.note && <p className="mt-0.5 whitespace-pre-wrap text-gray-800 [overflow-wrap:anywhere]">{e.note}</p>}
            <p className="mt-0.5 text-xs text-gray-500">
              {e.by}, {formatDateTime(e.at)}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The opened card over the board (from the right; the whole screen on a phone). Its link is /purchase?card=BID-0587. */
function CardPanel({
  id,
  card,
  needsOffer,
  onClose,
  onMove,
  onChanged,
}: {
  id: number;
  card: BoardCard | null;
  needsOffer: boolean;
  onClose: () => void;
  onMove: (card: BoardCard, to: BidStage) => void;
  onChanged: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box, true, { onEscape: onClose });
  const [version, setVersion] = useState(0);
  const { data, error, reload } = useApi<{ card: Proposal | null }>(`${PURCHASE_API}&view=card&proposal=${id}&v=${version}`);
  const post = usePost();
  const ticket = ticketId(id);
  const copyLink = useCopyCardLink(ticket);
  const onDecide = async (action: PurchaseAction, done: string) => {
    const ok = await post(action, done);
    if (ok) {
      reload();
      setVersion((v) => v + 1);
      onChanged();
    }
    return ok;
  };
  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden="true" />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={`${ticket}${card ? ` · ${card.product}` : ''}`}
        className="relative flex h-dvh w-full max-w-4xl flex-col bg-white shadow-xl"
      >
        <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-2 sm:px-6 sm:py-3">
          {/* One row on a phone: the stage under the number, "Copy link" in the ⋯ menu. */}
          <div className="flex min-w-0 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:gap-2">
            <span className="font-mono text-sm font-semibold text-gray-900">{ticket}</span>
            {card && <Pill tone={card.stage === 'won' ? 'green' : card.stage === 'lost' ? 'red' : 'blue'}>{STAGE_NAMES[card.stage]}</Pill>}
          </div>
          <span className="hidden sm:inline">
            <CopyCardLink ticket={ticket} />
          </span>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            {card && <MoveTo card={card} onMove={(to) => onMove(card, to)} />}
            <span className="sm:hidden">
              <ActionsMenu label={`More actions for ${ticket}`} actions={[{ label: 'Copy link', onSelect: () => void copyLink() }]} />
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close the card"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-6">
          {needsOffer && (
            <div role="note" className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
              <span>Choose the offer that went to the trader and press “Approve chosen offer”: the card moves to Offer sent.</span>
            </div>
          )}
          {error && <ErrorNote>{error}</ErrorNote>}
          {!data && !error && <Loading />}
          {data && !data.card && <EmptyState>{ticket} was not found. It may have been removed when its BID BUY lost all offers.</EmptyState>}
          {data?.card && (
            <ProposalCard
              key={`${data.card.id}-${data.card.status}`}
              proposal={data.card}
              onDecide={onDecide}
              onLost={() => card && onMove(card, 'lost')}
              bare
            />
          )}
          {data?.card && (
            <TicketRegulatorySection
              proposalId={id}
              onChanged={() => {
                setVersion((v) => v + 1);
                onChanged();
              }}
            />
          )}
          {data?.card && <History proposalId={id} version={version} onNote={onChanged} />}
        </div>
      </div>
    </div>
  );
}

/**
 * The BID BUY board (decisions of 15.12.2026): five columns, cards dragged between them on a computer and moved with
 * "Move to…" anywhere. Phones show one column at a time; tablets show columns of a fixed width that scroll sideways. Only the Purchase Manager and admins use it.
 */
export function Board({ layout = 'board' }: { layout?: 'board' | 'list' }) {
  const list = layout === 'list';
  const post = usePost();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  // The list also shows Won and Lost of the last year, so closed tickets stay findable (the board: 30 days).
  const { data, error, reload } = useApi<BidBoard>(`${PURCHASE_API}&view=board${list ? '&days=365' : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const [listStage, setListStage] = useState<ListStage>('all');
  const [page, setPage] = useState(1);
  const [rep, setRep] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [column, setColumn] = useState<BidStage>('new');
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<BidStage | null>(null);
  const [losing, setLosing] = useState<BoardCard | null>(null);
  const [needsOffer, setNeedsOffer] = useState(false);
  // Moves made on the board as loaded now, so a card does not jump back while the board reloads; a fresh board
  // already has them, so they apply only to the board they were made on.
  const [moves, setMoves] = useState<{ board: BidBoard | null; stages: Record<number, BidStage> }>({ board: null, stages: {} });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const openId = parseTicket(params.get('card'));
  const open = (card: BoardCard | number) => {
    const id = typeof card === 'number' ? card : card.id;
    setNeedsOffer(false);
    setParams((p) => {
      p.set('card', ticketId(id));
      return p;
    });
  };
  const close = () => {
    setNeedsOffer(false);
    setParams((p) => {
      p.delete('card');
      return p;
    });
  };

  const cards = useMemo(() => {
    const moved = moves.board === data ? moves.stages : {};
    return (data?.items ?? []).map((c) => (moved[c.id] ? { ...c, stage: moved[c.id] } : c));
  }, [data, moves]);
  const shown = filterCards(cards, { rep: rep || null, overdueOnly }, now);
  const reps = salesReps(cards);
  const byStage = (stage: BidStage) => sortColumn(stage, shown.filter((c) => c.stage === stage));
  const openCard = openId ? (cards.find((c) => c.id === openId) ?? null) : null;
  const listed = listStage === 'all' ? shown : shown.filter((c) => c.stage === listStage);
  const listPage = Math.min(page, Math.max(1, Math.ceil(listed.length / LIST_PAGE)));
  const pick = (stage: ListStage) => {
    setListStage(stage);
    setPage(1);
  };

  const move = async (card: BoardCard, to: BidStage, extra: { lostReason?: LostReason; note?: string } = {}) => {
    if (card.stage === to) return true;
    setMoves((m) => ({ board: data, stages: { ...(m.board === data ? m.stages : {}), [card.id]: to } }));
    const ok = await post({ action: 'move', proposalId: card.id, stage: to, ...extra }, `${card.ticket} moved to ${STAGE_NAMES[to]}`);
    if (!ok) {
      setMoves((m) => {
        const stages = { ...m.stages };
        delete stages[card.id];
        return { ...m, stages };
      });
    }
    reload();
    return ok;
  };

  /** A move from the board: Lost asks for the reason, Offer sent without a chosen offer opens the card to choose it. */
  const requestMove = (card: BoardCard, to: BidStage) => {
    if (card.stage === to) return;
    const needs = moveNeeds(card, to);
    if (needs === 'reason') setLosing(card);
    else if (needs === 'offer') {
      open(card);
      setNeedsOffer(true);
    } else void move(card, to);
  };

  const drop = (to: BidStage) => {
    const card = cards.find((c) => c.id === dragging);
    setDragging(null);
    setOver(null);
    if (card) requestMove(card, to);
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        {list
          ? 'The same tickets as on the board, as a list, with Won and Lost of the last year. Click a ticket to see its offers, history and notes.'
          : 'Every BID BUY from Apex Bid is a ticket. Drag it to the next column, or use “Move to…”. Click a card to see its offers, history and notes.'}
      </p>
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        <div className="relative md:min-w-56 md:flex-1 xl:max-w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            onKeyDown={(e) => {
              const id = e.key === 'Enter' ? parseTicket(search) : null;
              if (id && /bid/i.test(search)) open(id);
            }}
            placeholder="Search: BID-0587, product, customer, trader…"
            aria-label={list ? 'Search the tickets' : 'Search the board'}
            maxLength={100}
            className={`${field} w-full pl-9`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={rep}
            onChange={(e) => {
              setRep(e.target.value);
              setPage(1);
            }}
            aria-label="Trader"
            className={field}
          >
            <option value="">All traders</option>
            {reps.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700">
            <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={overdueOnly}
              onChange={(e) => {
                setOverdueOnly(e.target.checked);
                setPage(1);
              }}
            />
            Only overdue
          </label>
        </div>
        <div className="md:ml-auto">
          <CheckApexBid onChecked={reload} compact />
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && list && (
        <>
          <nav className="-mx-4 overflow-x-auto sm:mx-0" aria-label="Stage">
            <div className="flex gap-2 px-4 sm:flex-wrap sm:px-0">
              {(['all', ...BID_STAGES] as ListStage[]).map((s) => {
                const active = s === listStage;
                const count = s === 'all' ? shown.length : shown.filter((c) => c.stage === s).length;
                return (
                  <button
                    key={s}
                    type="button"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => pick(s)}
                    className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-medium sm:min-h-9 ${
                      active ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                    }`}
                  >
                    {s === 'all' ? 'All' : STAGE_NAMES[s]} <span className={active ? 'text-white/70' : 'text-gray-500'}>{count}</span>
                  </button>
                );
              })}
            </div>
          </nav>
          {listed.length === 0 ? (
            <EmptyState>{q ? `No tickets match “${q}” here. Try another stage or All.` : 'No tickets here.'}</EmptyState>
          ) : (
            <div className="min-w-0 overflow-hidden rounded-xl border border-gray-100 bg-white">
              <div
                aria-hidden
                className="hidden border-b border-gray-100 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-500 xl:grid xl:grid-cols-[6.5rem_minmax(0,2fr)_minmax(0,1fr)_6.5rem_7rem_minmax(11.5rem,1fr)_8rem] xl:gap-3"
              >
                <span>Ticket</span>
                <span>Product</span>
                <span>Trader</span>
                <span>Stage</span>
                <span>In stage</span>
                <span>Offer</span>
                <span />
              </div>
              <ul aria-label="Tickets">
                {listed.slice((listPage - 1) * LIST_PAGE, listPage * LIST_PAGE).map((card) => (
                  <TicketRow key={card.id} card={card} now={now} onOpen={() => open(card)} onMove={(to) => requestMove(card, to)} />
                ))}
              </ul>
            </div>
          )}
          <Pager page={listPage} total={listed.length} size={LIST_PAGE} onPage={setPage} />
          {(data.older.won ?? 0) + (data.older.lost ?? 0) > 0 && (
            <p className="text-center text-xs text-gray-500">Won and Lost of the last {data.days} days.</p>
          )}
        </>
      )}
      {data && !list && (
        <>
          {/* Phones: one column at a time. */}
          <nav className="-mx-4 overflow-x-auto md:hidden" aria-label="Columns">
            <div className="flex gap-2 px-4">
              {BID_STAGES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-current={s === column ? 'true' : undefined}
                  onClick={() => setColumn(s)}
                  className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-medium ${
                    s === column ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700'
                  }`}
                >
                  {STAGE_NAMES[s]} <span className={s === column ? 'text-white/70' : 'text-gray-500'}>{byStage(s).length}</span>
                </button>
              ))}
            </div>
          </nav>
          <div className="grid gap-3 md:flex md:items-start md:overflow-x-auto md:pb-3 xl:grid xl:grid-cols-5 xl:items-stretch xl:overflow-visible xl:pb-0">
            {BID_STAGES.map((stage) => {
              const list = byStage(stage);
              const older = data.older[stage] ?? 0;
              return (
                <section
                  key={stage}
                  aria-label={STAGE_NAMES[stage]}
                  data-stage={stage}
                  onDragOver={(e) => {
                    if (dragging === null) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setOver(stage);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    drop(stage);
                  }}
                  className={`min-w-0 md:w-72 md:shrink-0 xl:w-auto rounded-xl border border-t-4 border-gray-200 p-2 transition-colors ${COLUMN_ACCENT[stage]} ${
                    stage === column ? '' : 'hidden md:block'
                  } ${over === stage ? 'bg-red-50 ring-2 ring-[#CC1F1F]' : 'bg-slate-200/70'}`}
                >
                  <header className="flex items-center justify-between px-1.5 pt-1">
                    <h2 className="text-sm font-semibold text-gray-900">{STAGE_NAMES[stage]}</h2>
                    <span className="rounded-full bg-white px-2 text-xs font-medium text-gray-600">{list.length}</span>
                  </header>
                  <p className="px-1.5 pb-2 text-xs text-gray-500">{STAGE_HINTS[stage]}</p>
                  <ul className="space-y-2">
                    {list.map((card) => (
                      <TicketCard
                        key={card.id}
                        card={card}
                        now={now}
                        dragging={dragging === card.id}
                        onOpen={() => open(card)}
                        onMove={(to) => requestMove(card, to)}
                        onDragStart={() => setDragging(card.id)}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                      />
                    ))}
                  </ul>
                  {list.length === 0 && <p className="px-1.5 py-4 text-center text-xs text-gray-400">No cards</p>}
                  {(stage === 'won' || stage === 'lost') && (
                    <p className="px-1.5 pt-2 text-center text-xs text-gray-500">
                      Last {data.days} days{older > 0 && ` · ${older} older in the list`}
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}

      {openId && (
        <CardPanel
          id={openId}
          card={openCard}
          needsOffer={needsOffer}
          onClose={close}
          onMove={requestMove}
          onChanged={() => {
            setNeedsOffer(false);
            reload();
          }}
        />
      )}
      {losing && (
        <LostDialog
          card={losing}
          onClose={() => setLosing(null)}
          onSave={(reason, note) => move(losing, 'lost', { lostReason: reason ?? undefined, note: note || undefined })}
        />
      )}
    </div>
  );
}
