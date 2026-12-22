import { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, ChevronRight, Truck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { contractsReadOnly } from '../../../shared/contractsApi';
import { customerPickup, deliveryGroup, deliveryRoute, deliveryWindow, flagOf, packedShare, waitsForSignature, type DeliveryGroup, type DeliveryItem, type Place } from '../../../shared/deliveries';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { CONTRACTS_API } from '../contracts/common';
import { Widget, WidgetState } from './Widget';

// Deliveries widget (Paweł 9.12.2026, "widget dla logistyki"): what is overdue, due this week and in the next four
// weeks, from Contracts → Deliveries (the same data and the same rules, shared/deliveries.ts). The list shows the
// overdue deliveries and those of this week; the rest is one click away in Deliveries.

const MAX_ROWS = 6;

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const COUNTERS: { group: DeliveryGroup; label: string }[] = [
  { group: 'overdue', label: 'Overdue' },
  { group: 'week', label: 'This week' },
  { group: 'next', label: 'Next 4 weeks' },
];

function Counter({ label, count, to, alert }: { label: string; count: number; to: string; alert: boolean }) {
  return (
    <Link
      to={to}
      className="group block rounded-lg bg-[#F5F5F5] px-4 py-3 transition-colors hover:bg-gray-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
    >
      <p className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wider ${alert ? 'text-red-700' : 'text-gray-500'}`}>
        {label}
        <ChevronRight size={14} className="text-gray-400 group-hover:text-[#CC1F1F]" aria-hidden="true" />
      </p>
      <p className={`mt-1 text-2xl font-bold ${alert ? 'text-red-700' : 'text-gray-900'}`}>
        {count}
        <span className="ml-1 text-sm font-medium text-gray-500">{count === 1 ? 'delivery' : 'deliveries'}</span>
      </p>
    </Link>
  );
}

const placeText = (p: Place) => `${p.country ? `${flagOf(p.country)} ` : ''}${p.city || p.name}`;

function Row({ item, overdue }: { item: DeliveryItem; overdue: boolean }) {
  const sale = item.type === 'S';
  const { from, to } = deliveryRoute(item);
  const share = packedShare(item);
  return (
    <li>
      <Link
        to={`/contracts/${encodeURIComponent(item.id)}`}
        className="flex flex-col gap-1 px-1 py-2.5 hover:bg-gray-50 sm:flex-row sm:items-center sm:gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F] rounded-lg"
      >
        <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm sm:w-40 font-semibold tabular-nums ${overdue ? 'text-red-700' : 'text-gray-900'}`}>
          {sale ? <ArrowUpFromLine size={14} className="text-[#CC1F1F]" aria-label="Outgoing" /> : <ArrowDownToLine size={14} className="text-blue-700" aria-label="Incoming" />}
          {deliveryWindow(item.delivery)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-gray-900">
            <span className="font-medium tabular-nums">{item.id}</span> · {item.companyName}
            {item.enovaOrder && <span className="hidden text-gray-500 sm:inline"> · Enova {item.enovaOrder}</span>}
          </span>
          {/* Phones: the Enova number on its own line, so a long company name does not cut it off (11.12.2026). */}
          {item.enovaOrder && <span className="block text-xs text-gray-500 tabular-nums sm:hidden">Enova {item.enovaOrder}</span>}
          <span className="flex items-center gap-1 text-xs text-gray-600">
            {placeText(from)}
            <ArrowRight size={12} className="text-gray-400" aria-label="to" />
            {placeText(to)}
            {customerPickup(item) && <span className="text-amber-800"> (pickup)</span>}
          </span>
        </span>
        <span className="shrink-0 text-xs text-gray-600 sm:text-right">
          {item.shipping?.trackingNumber ? `Tracking ${item.shipping.trackingNumber}` : share === null ? '' : share > 0 ? `Packed ${Math.round(share * 100)}%${waitsForSignature(item) ? ', not signed yet' : ''}` : 'No packing list yet'}
        </span>
      </Link>
    </li>
  );
}

/** Deliveries that need attention: for people who see every contract (seesDeliveries, shared/dashboard.ts). */
export function DeliveriesWidget({ className }: { className?: string }) {
  const user = useAuth((s) => s.user);
  const [items, setItems] = useState<DeliveryItem[] | null>(null);
  const [own, setOwn] = useState(false);
  const [error, setError] = useState('');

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

  const groups = useMemo(() => {
    const today = todayIso();
    const by: Record<DeliveryGroup, DeliveryItem[]> = { overdue: [], week: [], next: [], later: [], undated: [], done: [] };
    for (const item of items ?? []) by[deliveryGroup(item, today)].push(item);
    const start = (i: DeliveryItem) => i.delivery.dateFrom || i.delivery.dateTo || '';
    for (const list of Object.values(by)) list.sort((a, b) => start(a).localeCompare(start(b)) || a.id.localeCompare(b.id));
    return by;
  }, [items]);

  // Logistics with View contracts only has Deliveries as the start of Contracts; the others have it as a tab.
  const link = user && contractsReadOnly(user) ? '/contracts' : '/contracts/deliveries';
  const urgent = [...groups.overdue.map((i) => ({ i, overdue: true })), ...groups.week.map((i) => ({ i, overdue: false }))];
  const more = urgent.length - MAX_ROWS;

  return (
    <Widget id="deliveries" title={own ? 'My deliveries' : 'Deliveries'} icon={Truck} className={className}>
      {error ? (
        <WidgetState kind="error">{error}</WidgetState>
      ) : !items ? (
        <WidgetState kind="loading" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {COUNTERS.map((c) => (
              <Counter key={c.group} label={c.label} count={groups[c.group].length} to={link} alert={c.group === 'overdue' && groups.overdue.length > 0} />
            ))}
          </div>
          {urgent.length > 0 ? (
            <ul className="mt-3 divide-y divide-gray-100" aria-label="Overdue and this week">
              {urgent.slice(0, MAX_ROWS).map(({ i, overdue }) => <Row key={i.id} item={i} overdue={overdue} />)}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-gray-500">Nothing overdue and nothing due this week.</p>
          )}
          <p className="mt-3 text-xs text-gray-500">
            {more > 0 && (
              <>
                <Link to={link} className="font-medium text-[#CC1F1F] hover:underline">{more} more in Deliveries.</Link>{' '}
              </>
            )}
            {own && 'Your contracts only. '}
            Overdue: sales contracts whose delivery date has passed and whose signed packing lists do not cover every product yet.
          </p>
        </>
      )}
    </Widget>
  );
}
