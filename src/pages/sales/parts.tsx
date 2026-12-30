import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowDown, ArrowUp, Gauge, Info, ShieldAlert, TrendingDown, Users } from 'lucide-react';
import { ALERT_TITLES, alertLine, inquiryReason, pct, sortAlerts, topReasons, type AlertCode, type InquiryStats, type SalesAlert } from '../../../shared/salesApi.ts';
import { Card, CardBody, CardHeader } from '../../components/Card';
import { Pill } from '../../components/Pill';
import { EmptyState } from '../../components/States';
import { TILES, hours, num, share } from './format';

// The cards, tiles and lists of Sales performance, also used by My results (/results).

export function SectionCard({ title, icon, note, children, className = '' }: { title: ReactNode; icon?: ReactNode; note?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={`min-w-0 ${className}`}>
      <CardHeader className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-gray-900">
          {icon}
          {title}
        </h2>
        {note && <div className="text-xs text-gray-500">{note}</div>}
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

export function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white px-4 py-3 shadow-sm">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-gray-900 tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

interface PhoneRow {
  key: string | number;
  title: ReactNode;
  /** On the right of the title, e.g. the value of a contract. */
  aside?: ReactNode;
  facts?: [label: string, value: ReactNode][];
  below?: ReactNode;
}

/** A wide table on a phone: a card per row with the numbers under their labels, like the ranking. Next to a table in "hidden md:block". */
export function PhoneRows({ rows, columns = 3 }: { rows: PhoneRow[]; columns?: 2 | 3 }) {
  return (
    <ul className="divide-y divide-gray-100 md:hidden">
      {rows.map((r) => (
        <li key={r.key} className="py-3 first:pt-0 last:pb-0">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <div className="min-w-0 font-medium text-gray-900">{r.title}</div>
            {r.aside && <div className="shrink-0 font-medium tabular-nums text-gray-900">{r.aside}</div>}
          </div>
          {r.facts && (
            <dl className={`mt-2 grid gap-x-3 gap-y-2 text-sm ${columns === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {r.facts.map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-gray-500">{label}</dt>
                  <dd className="tabular-nums text-gray-900">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {r.below && <div className="mt-2 text-sm text-gray-600">{r.below}</div>}
        </li>
      ))}
    </ul>
  );
}

export function Change({ value }: { value: number | null }) {
  if (value == null) return <span className="text-gray-500">–</span>;
  const down = value < 0;
  return (
    <span className={`inline-flex items-center gap-0.5 tabular-nums ${down ? 'text-red-700' : 'text-green-700'}`}>
      {down ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />}
      {pct(Math.abs(value), 0)}
      <span className="sr-only">{down ? 'down' : 'up'}</span>
    </span>
  );
}

const ALERT_ICONS: Record<AlertCode, ReactNode> = {
  complaints: <ShieldAlert size={18} className="text-red-600" aria-hidden="true" />,
  no_contract: <AlertTriangle size={18} className="text-amber-600" aria-hidden="true" />,
  drop_30d: <TrendingDown size={18} className="text-amber-600" aria-hidden="true" />,
  client_share: <Users size={18} className="text-amber-600" aria-hidden="true" />,
  break_even_pace: <Gauge size={18} className="text-red-600" aria-hidden="true" />,
};

export function AlertList({ alerts, linkTraders = true }: { alerts: SalesAlert[]; linkTraders?: boolean }) {
  if (!alerts.length) return <EmptyState>No alerts. Every trader is within the thresholds.</EmptyState>;
  return (
    <ul className="divide-y divide-gray-100">
      {sortAlerts(alerts).map((a, i) => (
        <li key={`${a.code}-${a.employee_id}-${a.subject}-${i}`} className="flex gap-3 py-3">
          <span className="mt-0.5 shrink-0">{ALERT_ICONS[a.code as AlertCode] ?? <Info size={18} className="text-gray-400" aria-hidden="true" />}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-gray-900">
              <span className="font-medium">{ALERT_TITLES[a.code as AlertCode] ?? a.label}</span>
              {linkTraders && a.full_name && (
                <>
                  {' · '}
                  {linkTraders && a.employee_id != null && a.code !== 'client_share' ? (
                    <Link className="link" to={`/sales/${a.employee_id}`}>
                      {a.full_name}
                    </Link>
                  ) : (
                    a.full_name
                  )}
                </>
              )}
            </p>
            <p className="text-sm text-gray-600">{alertLine(a)}</p>
            {a.code === 'complaints' && a.detail && (
              <details className="mt-1 text-sm text-gray-600">
                <summary className="cursor-pointer select-none text-xs text-gray-500">What the e-mails say</summary>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
                  {a.detail.split(' | ').map((line, k) => (
                    <li key={k}>{line}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function InquiryKpis({ stats, label }: { stats: InquiryStats; label?: string }) {
  return (
    <div className={`${TILES} lg:grid-cols-5`}>
      <Kpi label={label ?? 'Inquiries'} value={num(stats.inquiries)} sub={`${num(stats.fromForms)} from the website form`} />
      <Kpi label="Replied" value={share(stats.replied, stats.inquiries)} sub={`first reply after ${hours(stats.medianReplyH)} (median)`} />
      <Kpi label="With an offer" value={share(stats.offers, stats.inquiries)} sub={`offer after ${hours(stats.medianOfferH)} (median)`} />
      <Kpi label="Contracts" value={num(stats.contracts)} sub={`${share(stats.contracts, stats.inquiries)} of inquiries`} />
      <Kpi label="Waiting for our reply" value={num(stats.waitingOnUs)} sub={`${num(stats.open)} open · ${num(stats.closed)} closed`} />
    </div>
  );
}

export function ReasonPills({ reasons, limit }: { reasons: Record<string, number>; limit?: number }) {
  const top = topReasons(reasons, limit ?? 99);
  if (!top.length) return <span className="text-gray-400">–</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {top.map((r) => (
        <Pill key={r.code} tone={r.code === 'we_did_not_reply' ? 'amber' : 'muted'}>
          {inquiryReason(r.code)} {r.count}
        </Pill>
      ))}
    </span>
  );
}
