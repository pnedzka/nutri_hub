import { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Match } from './ContractList';
import { countryName, type SearchMatch } from '../../../shared/contractsApi.ts';
import {
  DELIVERY_GROUP_LABELS,
  customerPickup,
  dayLabel,
  deliveryPlan,
  deliveryRoute,
  deliverySearch,
  deliveryWindow,
  flagOf,
  issuedLists,
  shipments,
  packedShare,
  waitsForSignature,
  type DeliveryItem,
  type Place,
} from '../../../shared/deliveries.ts';
import { Input } from '../../components/Input';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { CONTRACTS_API } from './common';
import { StatusPill } from './ui';

// Deliveries (Paweł, 9.12.2026): the logistics plan of the contracts by delivery date, for people who see every contract
// (logistics with View contracts, administration, signers; traders since 10.12.2026 with their own contracts only). Rules in shared/deliveries.ts.

type Direction = 'all' | 'S' | 'P';

const fmtQty = (n: number) => n.toLocaleString('pl-PL', { maximumFractionDigits: 3 });
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function PlaceLine({ label, place }: { label: string; place: Place }) {
  const where = [place.city, place.country ? countryName(place.country) : ''].filter(Boolean).join(', ');
  return (
    <p className="flex items-baseline gap-x-1.5 text-sm">
      <span className="w-10 shrink-0 text-xs font-medium uppercase tracking-wide text-gray-500">{label}</span>
      {/* The flag stays with the company; the town goes under it on phones and tablets, beside it on a computer. */}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="font-medium text-gray-900">
          {place.country && <span aria-hidden="true">{flagOf(place.country)}&nbsp;</span>}
          {place.name}
        </span>
        {(where || place.note) && (
          <span className="block text-gray-600 xl:inline">
            <span className="hidden xl:inline"> · </span>
            {where || place.note}
          </span>
        )}
      </span>
    </p>
  );
}

function Row({ item, match, q }: { item: DeliveryItem; match: SearchMatch | null; q: string }) {
  const share = packedShare(item);
  const issued = issuedLists(item);
  const sale = item.type === 'S';
  const { from, to } = deliveryRoute(item);
  const sent = shipments(item);
  return (
    <li>
      <Link to={`/contracts/${encodeURIComponent(item.id)}`} className="flex flex-col sm:flex-row sm:items-start gap-x-4 gap-y-2 px-4 sm:px-6 py-3 hover:bg-gray-50">
        <div className="sm:w-44 shrink-0 space-y-0.5">
          <p className={`inline-flex items-center gap-1 text-xs font-medium ${sale ? 'text-[#CC1F1F]' : 'text-blue-700'}`}>
            {sale ? <ArrowUpFromLine size={12} aria-hidden /> : <ArrowDownToLine size={12} aria-hidden />}
            {sale ? 'Outgoing' : 'Incoming'}
          </p>
          <p className="text-xs text-gray-500">Delivery</p>
          <p className="text-sm font-semibold text-gray-900 tabular-nums">{deliveryWindow(item.delivery)}</p>
          {sent.map((s) => (
            <p key={s.id} className="text-xs text-gray-600 tabular-nums">{s.issued ? 'Shipped' : 'Planned shipment'} {dayLabel(s.date)}</p>
          ))}
        </div>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 pb-1 text-sm">
            <span className="font-semibold text-gray-900 tabular-nums">{item.id}</span>
            {item.enovaOrder
              ? <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium text-gray-800 tabular-nums">Enova {item.enovaOrder}</span>
              : <span className="text-xs text-gray-500">Enova number not entered yet</span>}
            {customerPickup(item) && (
              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800">Customer pickup</span>
            )}
            {item.shipping?.trackingNumber && (
              <span className="rounded bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-800 tabular-nums">Tracking {item.shipping.trackingNumber}</span>
            )}
          </p>
          <PlaceLine label="From" place={from} />
          <PlaceLine label="To" place={to} />
          <p className="pt-1 text-sm text-gray-700">
            {item.products.map((p, i) => (
              <span key={i} className="mr-3 inline-block">
                {p.name} <span className="whitespace-nowrap tabular-nums text-gray-500">{fmtQty(p.quantity)} {p.unit}</span>
              </span>
            ))}
          </p>
          <p className="text-xs text-gray-500">
            {item.ownerName}
            {item.delivery.incoterm ? ` · ${item.delivery.incoterm}${item.delivery.city ? ` ${item.delivery.city}` : ''}` : ''}
          </p>
          {match && <Match match={match} q={q} />}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
          <StatusPill status={item.status} />
          {share !== null && (
            <p className="text-xs text-gray-600 whitespace-nowrap" title="Quantity in packing lists, by product">
              {share > 0 ? `In packing lists ${Math.round(share * 100)}%` : 'No packing list yet'}
              {issued > 0 ? ` · ${issued} issued` : ''}
              {waitsForSignature(item) ? ' · not signed yet' : ''}
            </p>
          )}
        </div>
      </Link>
    </li>
  );
}

export function Deliveries() {
  const [items, setItems] = useState<DeliveryItem[] | null>(null);
  const [own, setOwn] = useState(false);
  const [error, setError] = useState('');
  const [direction, setDirection] = useState<Direction>('all');
  const [q, setQ] = useState('');
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<{ items: DeliveryItem[]; scope?: 'all' | 'mine' }>(`${CONTRACTS_API}&view=deliveries`, { signal: controller.signal })
      .then((r) => {
        setOwn(r.scope === 'mine');
        setItems(r.items);
      })
      .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    return () => controller.abort();
  }, []);

  const { plan, matches } = useMemo(() => {
    const matches = new Map<string, SearchMatch | null>();
    if (!items) return { plan: [], matches };
    const found = items.filter((i) => {
      if (direction !== 'all' && i.type !== direction) return false;
      const { hit, match } = deliverySearch(i, q);
      if (hit) matches.set(i.id, match);
      return hit;
    });
    return { plan: deliveryPlan(found, todayIso()), matches };
  }, [items, direction, q]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!items) return <Loading />;
  // A search looks in shipped and past deliveries too.
  const searching = q.trim() !== '';
  const shown = plan.filter((g) => showDone || searching || g.group !== 'done');
  const hiddenDone = searching ? 0 : plan.find((g) => g.group === 'done')?.items.length ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 text-sm" role="group" aria-label="Direction">
          {([['all', 'All'], ['S', 'Outgoing (sales)'], ['P', 'Incoming (purchases)']] as [Direction, string][]).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={direction === id} onClick={() => setDirection(id)}
              className={`min-h-11 sm:min-h-0 rounded-md px-3 py-1.5 font-medium ${direction === id ? 'bg-[#CC1F1F] text-white' : 'text-gray-600 hover:bg-gray-100'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex-1">
          <Input aria-label="Search deliveries" placeholder="Search everything: company, product, enova, city, carrier…" leftIcon={<Search size={16} />}
            value={q} onChange={(e) => setQ(e.target.value)} className="text-base sm:text-sm" />
        </div>
      </div>
      <p className="text-xs text-gray-500">
        {own ? 'Your contracts' : 'Contracts'} of the last 12 months by delivery date. A sales contract counts as shipped when its signed packing lists cover every product.
      </p>
      {!shown.length && <EmptyState card>{q ? 'No deliveries match the search.' : 'No deliveries planned.'}</EmptyState>}
      {shown.map((g) => (
        <section key={g.group} className="space-y-2" aria-label={DELIVERY_GROUP_LABELS[g.group]}>
          <h2 className={`text-xs font-semibold uppercase tracking-wider ${g.group === 'overdue' ? 'text-red-700' : 'text-gray-500'}`}>
            {DELIVERY_GROUP_LABELS[g.group]} <span className="font-normal">({g.items.length})</span>
          </h2>
          <ul className="bg-white rounded-xl shadow-sm border border-gray-100 divide-y divide-gray-100">
            {g.items.map((i) => <Row key={i.id} item={i} match={matches.get(i.id) ?? null} q={q} />)}
          </ul>
        </section>
      ))}
      {hiddenDone > 0 && (
        <div className="text-center">
          <button type="button" onClick={() => setShowDone(!showDone)} className="min-h-11 sm:min-h-0 text-sm font-medium text-[#CC1F1F] hover:underline">
            {showDone ? 'Hide shipped and past' : `Show shipped and past (${hiddenDone})`}
          </button>
        </div>
      )}
    </div>
  );
}
