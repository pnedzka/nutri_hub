import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, X } from 'lucide-react';
import { useState } from 'react';
import {
  DEFAULT_OPTION_SORT,
  bidSellMessage,
  PROPOSAL_STATUS_NAMES,
  TOP_OPTIONS,
  eurAtNbp,
  nextOptionSort,
  sortOptions,
  topOptions,
  type OptionSort,
  type OptionSortKey,
  type Proposal,
  type ProposalStatus,
  type PurchaseAction,
} from '../../../shared/purchaseApi.ts';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { formatDateTime } from '../../lib/format';
import { RegulatoryBadge } from '../../components/Regulatory';
import { reasons, sourceLine, warns } from '../../../shared/regulatory.ts';
import { dateAgo, day, money, kg, sourceName } from './format';
import { OfferSearch } from './OfferSearch';
import { useNbpRates } from './nbp';
import { CopyBidSell, CopyEmail, OpenInSpark, Pill, Price, TicketCopy } from './ui';
import { ticketId, ticketLine } from '../../../shared/bidBoard.ts';

const STATUS_TONE: Record<ProposalStatus, 'amber' | 'green' | 'red' | 'gray' | 'blue'> = {
  pending_review: 'amber',
  approved: 'green',
  rejected: 'red',
  sent: 'blue',
  expired: 'gray',
};

const th = 'px-3 py-2 text-left text-xs font-medium text-gray-500 whitespace-nowrap';
const td = 'px-3 py-2.5 align-top max-sm:block max-sm:p-0';

/** The offers' sort on a phone, where they are cards without column headers. */
const SORT_NAMES: [OptionSortKey, string][] = [
  ['rank', 'Best offers first'],
  ['supplier', 'Supplier'],
  ['price', 'Purchase price'],
  ['quantity', 'Quantity'],
  ['terms', 'Terms'],
  ['offered', 'Offer date'],
];

/** A column header that sorts the card's offers on a click; the arrow shows the current order. */
function SortHeader({ label, column, sort, onSort, className = '' }: { label: string; column: OptionSortKey; sort: OptionSort; onSort: (key: OptionSortKey) => void; className?: string }) {
  const active = sort.key === column;
  const Icon = !active ? ArrowUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={`${th} ${className}`} aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(column)}
        title={`Sort by ${label.toLowerCase()}`}
        className={`-mx-1 inline-flex min-h-11 items-center gap-1 rounded px-1 hover:text-gray-900 sm:min-h-0 ${active ? 'text-gray-900' : ''}`}
      >
        {label}
        <Icon className={`h-3.5 w-3.5 ${active ? '' : 'text-gray-300'}`} aria-hidden />
      </button>
    </th>
  );
}

/** A full BID BUY card with its offers; also the panel of a card opened on the board (Board.tsx). */
export function ProposalCard({
  proposal: p,
  onDecide,
  onLost,
  bare = false,
}: {
  proposal: Proposal;
  onDecide: (action: PurchaseAction, done: string) => Promise<boolean>;
  /** "Move to Lost…": the board's dialog that asks why (every lost card has a reason, Paweł 16.12.2026). */
  onLost: () => void;
  bare?: boolean;
}) {
  const [option, setOption] = useState<number | null>(p.chosenOptionId ?? p.options[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [sort, setSort] = useState<OptionSort>(DEFAULT_OPTION_SORT);
  const open = p.status === 'pending_review';
  const decided = p.status === 'approved' || p.status === 'rejected';
  // Missing until db/central/bid_option_reject.sql runs in the central database.
  const rejected = p.rejected ?? [];
  // Missing until db/central/bid_card_ranking.sql runs in the central database.
  const sold = p.sold ?? [];
  const soldOptions = sold.map((s) => s.optionId);
  // Missing until db/central/bid_card_purchases.sql runs in the central database.
  const purchases = p.purchases ?? [];
  // The best offers first; the chosen and the sold ones stay visible wherever they rank.
  const shown = showAll ? p.options : topOptions(p.options, [p.chosenOptionId, option, ...soldOptions]);
  const hidden = p.options.length - shown.length;
  // Sorting orders the offers on view (the best 5, or all of them after Show all); the ranking stays the default.
  const options = sortOptions(shown, sort);
  const onSort = (key: OptionSortKey) => setSort(nextOptionSort(sort, key));

  const decide = async (action: PurchaseAction, done: string) => {
    setBusy(true);
    const ok = await onDecide(action, done);
    setBusy(false);
    return ok;
  };

  const rates = useNbpRates();
  const target = { priceEurPerKg: p.targetPriceEurPerKg, price: p.targetPrice, currency: p.targetCurrency, priceUnit: p.targetPriceUnit };
  const targetEur = eurAtNbp(target, rates);
  const request = [
    kg(p.requestedKg),
    [p.requestedIncoterms, p.requestedLocation].filter(Boolean).join(' '),
    p.targetPriceEurPerKg !== null && `target ${money(target)}${targetEur ? ` (≈ ${targetEur} NBP)` : ''}`,
  ]
    .filter(Boolean)
    .join(' · ');

  const ticket = ticketId(p.id);
  const Wrapper = bare ? 'div' : Card;

  return (
    <Wrapper className={bare ? '' : 'p-4 sm:p-5'}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <TicketCopy ticket={ticket} line={ticketLine({ ticket, product: p.product, salesRep: p.salesRep })} />
          <h3 className="text-base font-semibold text-gray-900 [overflow-wrap:anywhere]">{p.product}</h3>
          <p className="mt-0.5 text-xs text-gray-500">
            {[p.category, `BID BUY ${dateAgo(p.bidBuyAt)}`, open && p.openUntil && `open until ${day(p.openUntil)}`].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.regulatory && p.regulatory.status !== 'unchecked' && <RegulatoryBadge status={p.regulatory} />}
          <Pill tone={STATUS_TONE[p.status]}>{PROPOSAL_STATUS_NAMES[p.status]}</Pill>
        </div>
      </div>
      {p.regulatory && warns(p.regulatory) && (
        <div role="note" className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${p.regulatory.status === 'forbidden' ? 'border-red-200 bg-red-50 text-red-900' : p.regulatory.status === 'pending' ? 'border-gray-200 bg-gray-50 text-gray-700' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {p.regulatory.status === 'forbidden'
              ? 'Not allowed in the EU as food: offer it only for export, feed or a customer with an authorisation. '
              : p.regulatory.status === 'pending' ? 'Status unclear: check before offering. ' : ''}
            {reasons(p.regulatory)[0]}
            <span className="block text-xs opacity-80">{sourceLine(p.regulatory)}</span>
          </span>
        </div>
      )}

      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-gray-500">Sales rep</dt>
          <dd className="text-gray-900">{p.salesRep ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500">Customer</dt>
          <dd className="text-gray-900">{p.customer ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500">Request</dt>
          <dd className="text-gray-900">{request || '—'}</dd>
        </div>
      </dl>
      {sold.map((s) => (
        <div key={s.dealId} className="mt-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">
          <p className="font-medium">
            {s.certain ? 'Sold in Apex Bid' : 'Probably sold in Apex Bid'}
            <span className="font-normal">
              {' · '}
              {[dateAgo(s.soldAt), s.trader, kg(s.quantityKg)].filter(Boolean).join(' · ')}
            </span>
          </p>
          <p className="text-xs text-green-800">
            {s.certain ? 'Apex Bid linked this sale to the BID BUY.' : 'Matched by product, chat and time, so check the message.'}{' '}
            {s.optionId ? 'The sold offer is marked below.' : 'The sold offer is not on this card.'}
            {open && ' The card stays open until you approve or reject it.'}
          </p>
          {s.text && (
            <details className="mt-1">
              <summary className="cursor-pointer select-none text-xs text-green-800">BID SOLD message</summary>
              <pre className="mt-1 whitespace-pre-wrap font-sans text-sm [overflow-wrap:anywhere]">{s.text}</pre>
            </details>
          )}
        </div>
      ))}
      {p.bidBuyText && (
        // Open by default (decision of 18.11.2026): the WhatsApp message is what Michał reads first.
        <details open className="mt-2 text-sm">
          <summary className="cursor-pointer select-none text-xs text-gray-500">BID BUY message</summary>
          <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-gray-50 p-3 font-sans text-sm text-gray-800 [overflow-wrap:anywhere]">{p.bidBuyText}</pre>
        </details>
      )}

      {/* What we last paid for the product: purchase contracts from the intranet. Information next to the offers, not an offer. */}
      {purchases.length > 0 && (
        <div className="mt-3 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-sm">
          <p className="text-xs font-medium text-gray-500">
            Last purchases (contracts)
            {(p.purchasesTotal ?? 0) > purchases.length && <span className="font-normal"> · latest {purchases.length} of {p.purchasesTotal}</span>}
          </p>
          <ul className="mt-1 space-y-1">
            {purchases.map((c) => (
              <li key={c.id} className="text-gray-800 [overflow-wrap:anywhere]">
                <Price price={c} className="font-medium" />
                {' · '}
                {[c.supplier ?? 'Unknown supplier', kg(c.quantityKg), c.incoterms, c.date && dateAgo(c.date)].filter(Boolean).join(' · ')}
                <span className="block text-xs text-gray-500">
                  {[c.contractId && `Contract ${c.contractId}`, c.buyer, c.productName !== p.product && c.productName].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* The best offers by rank (decision of 10.11.2026); "Show all" brings every offer for the product, scrolling inside the card. */}
      {p.options.length > 1 && (
        <label className="mt-3 flex items-center gap-2 text-xs text-gray-500 sm:hidden">
          Sort
          <select
            value={sort.key}
            onChange={(e) => setSort(nextOptionSort(DEFAULT_OPTION_SORT, e.target.value as OptionSortKey))}
            className="min-h-11 flex-1 rounded-lg border border-gray-200 bg-white px-3 text-gray-900"
          >
            {SORT_NAMES.map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {/* On a phone every offer is a card (one table in the page, laid out as blocks), so nothing hides to the right. */}
      <div className="mt-3 sm:max-h-[22rem] sm:overflow-auto">
        <table className="w-full text-sm max-sm:block sm:min-w-[42rem]">
          <thead className="max-sm:hidden sticky top-0 z-10 border-y border-gray-100 bg-gray-50">
            <tr>
              <SortHeader label="#" column="rank" sort={sort} onSort={onSort} className="w-14" />
              <SortHeader label="Supplier" column="supplier" sort={sort} onSort={onSort} />
              <SortHeader label="Purchase price" column="price" sort={sort} onSort={onSort} />
              <SortHeader label="Quantity" column="quantity" sort={sort} onSort={onSort} />
              <SortHeader label="Terms" column="terms" sort={sort} onSort={onSort} />
              <SortHeader label="Offer" column="offered" sort={sort} onSort={onSort} />
              {open && (
                <th className={`${th} w-10`}>
                  <span className="sr-only">Not this product</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="sm:divide-y sm:divide-gray-100 max-sm:block max-sm:space-y-2">
            {options.map((o) => {
              const chosen = p.chosenOptionId === o.id;
              return (
                <tr
                  key={o.id}
                  className={`max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-1.5 max-sm:rounded-lg max-sm:border max-sm:border-gray-200 max-sm:p-3 ${chosen ? 'bg-green-50/60' : ''}`}
                >
                  <td className={`${td} whitespace-nowrap max-sm:row-start-1`}>
                    {open ? (
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="radio"
                          name={`proposal-${p.id}`}
                          aria-label={`Option ${o.rank}`}
                          className="mt-0.5 h-4 w-4 accent-[#CC1F1F]"
                          checked={option === o.id}
                          onChange={() => setOption(o.id)}
                        />
                        <span className="text-xs text-gray-500">{o.rank}</span>
                      </label>
                    ) : (
                      <span className="text-gray-500">{o.rank}</span>
                    )}
                  </td>
                  <td className={`${td} sm:min-w-40 max-sm:col-start-2 max-sm:row-start-1`}>
                    <p className="font-medium text-gray-900">{o.supplier ?? (o.trader ? `BID SELL from ${o.trader}` : 'Unknown supplier')}</p>
                    {o.productName && <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{o.productName}</p>}
                    {o.bidSell && (
                      <p className="mt-1">
                        <Pill tone="blue" title={o.bidSell.text ?? undefined}>
                          {['BID SELL', o.bidSell.offeredAt && day(o.bidSell.offeredAt), o.bidSell.trader].filter(Boolean).join(' · ')}
                        </Pill>
                        {o.bidSell.paymentTerms && <span className="ml-1.5 text-xs text-gray-500">{o.bidSell.paymentTerms}</span>}
                      </p>
                    )}
                    {soldOptions.includes(o.id) && (
                      <p className="mt-1">
                        <Pill tone="green">Sold</Pill>
                      </p>
                    )}
                    <div className="-ml-2 flex flex-wrap">
                      <CopyEmail email={o.email} of={o.emailOf} />
                      <OpenInSpark mailbox={o.mailbox} messageId={o.messageId} />
                      <CopyBidSell text={bidSellMessage(o, p.product, ticket)} />
                    </div>
                  </td>
                  <td className={`${td} max-sm:col-span-2 max-sm:col-start-2`}>
                    <Price price={o} />
                  </td>
                  <td className={`${td} whitespace-nowrap text-gray-700 max-sm:col-span-2 max-sm:col-start-2 ${o.quantityKg === null ? 'max-sm:hidden' : ''}`}>
                    {o.quantityKg !== null ? kg(o.quantityKg) : '—'}
                  </td>
                  <td className={`${td} text-gray-700 max-sm:col-span-2 max-sm:col-start-2 ${o.incoterms || o.location || o.leadTime ? '' : 'max-sm:hidden'}`}>
                    {[o.incoterms, o.location].filter(Boolean).join(' ') || '—'}
                    {o.leadTime && <p className="text-xs text-gray-500">{o.leadTime}</p>}
                  </td>
                  <td className={`${td} text-gray-700 max-sm:col-span-2 max-sm:col-start-2`}>
                    <p className="whitespace-nowrap">{dateAgo(o.offeredAt)}</p>
                    <p className="text-xs text-gray-500">{sourceName(o.source)}</p>
                  </td>
                  {open && (
                    <td className={`${td} text-right max-sm:col-start-3 max-sm:row-start-1`}>
                      <button
                        type="button"
                        disabled={busy}
                        title="Not this product: hide offers with this name from this product's cards and send the name to Products to review"
                        aria-label={`Not this product: ${o.productName ?? o.supplier ?? `option ${o.rank}`}`}
                        onClick={() =>
                          void decide({ action: 'rejectOption', optionId: o.id }, 'Offer hidden. The name is waiting in Products to review.')
                        }
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-[#CC1F1F] disabled:opacity-50 sm:min-h-8 sm:min-w-8"
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {p.options.length > TOP_OPTIONS && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3">
          <Button size="sm" variant="ghost" className="-ml-2 min-h-11 sm:min-h-0" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? `Show the best ${TOP_OPTIONS}` : `Show all ${p.options.length} offers`}
          </Button>
          {!showAll && hidden > 0 && <p className="text-xs text-gray-500">{hidden} more, ranked lower</p>}
        </div>
      )}
      {open && p.options.length === 0 && (
        <p className="mt-3 text-sm text-gray-500">No supplier offers left for this product. Reject the proposal or wait for new offers.</p>
      )}
      {rejected.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer select-none text-xs text-gray-500">
            {rejected.length === 1 ? '1 offer name' : `${rejected.length} offer names`} marked as not this product
          </summary>
          <ul className="mt-1 divide-y divide-gray-100 rounded-lg bg-gray-50">
            {rejected.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-gray-900 [overflow-wrap:anywhere]">{r.productName}</p>
                  <p className="text-xs text-gray-500">
                    {[r.supplier, `${r.rejectedBy}, ${formatDateTime(r.rejectedAt)}`].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-11 sm:min-h-0"
                  disabled={busy}
                  onClick={() => void decide({ action: 'restoreOption', rejectionId: r.id }, 'Offer restored')}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <OfferSearch proposalId={p.id} open={open} busy={busy} onDecide={decide} />

      {(p.reviewedBy || p.reviewNote) && (
        <p className="mt-3 text-xs text-gray-500">
          {p.reviewedBy && `${PROPOSAL_STATUS_NAMES[p.status]} by ${p.reviewedBy}, ${formatDateTime(p.reviewedAt)}`}
          {p.reviewNote && ` · “${p.reviewNote}”`}
        </p>
      )}

      {open && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            className="min-h-11 sm:min-h-0"
            isLoading={busy}
            disabled={!option}
            onClick={() => option && void decide({ action: 'decide', proposalId: p.id, status: 'approved', optionId: option }, 'Proposal approved')}
          >
            Approve chosen offer
          </Button>
          <Button variant="ghost" className="min-h-11 sm:min-h-0" disabled={busy} onClick={onLost}>
            Move to Lost…
          </Button>
        </div>
      )}
      {decided && (
        <div className="mt-3">
          <Button
            size="sm"
            variant="ghost"
            className="min-h-11 sm:min-h-0"
            isLoading={busy}
            onClick={() => void decide({ action: 'decide', proposalId: p.id, status: 'pending_review' }, 'Back to review')}
          >
            Undo decision
          </Button>
        </div>
      )}
    </Wrapper>
  );
}
