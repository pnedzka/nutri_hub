import { useMemo, useState, type ReactNode } from 'react';
import { formatDay, formatDayTime, formatNumber } from '../../../shared/format.ts';
import { ModuleTabs } from '../../components/ModuleTabs';
import { SettingsPage } from './SettingsPage';
import { ReportView, ReportsList } from './ReportsPage';
import { PeriodPicker } from './PeriodPicker';
import { usePeriod, withQuery } from './usePeriod';
import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { AlertTriangle, ArrowDown, ArrowUp, BarChart3, Gauge, Inbox, Info, Mail, ShieldAlert, TrendingDown, Users } from 'lucide-react';
import {
  ALERT_TITLES,
  FORECAST_FROM_DAY,
  alertLine,
  eur,
  inquiryReason,
  inquiryStage,
  linkedinCount,
  linkedinLabel,
  monthLabel,
  pct,
  periodChange,
  purchaseCommission,
  quarterForecast,
  quarterLabel,
  sharePct,
  sortAlerts,
  sortTraders,
  targetPct,
  topReasons,
  traderIdOf,
  type AlertCode,
  type InquiryStats,
  type QuarterPace,
  type LinkedinLatest,
  type SalesAlert,
  type SalesBoard,
  type SalesTrader,
  type SortKey,
  type TraderMargin,
  type TraderRow,
} from '../../../shared/salesApi.ts';
import { Card, CardBody, CardHeader } from '../../components/Card';
import { PageHeader } from '../../components/PageHeader';
import { CrumbsContext, HOME, useModuleTrail } from '../../lib/breadcrumbs';
import { Pill } from '../../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { useApi } from '../leave/useApi';
import { meetingsLabel } from '../../../shared/salesPay.ts';
import { BarChart, GoalBar, GoalLegend, Legend, PercentLines, Scatter, ShareBar, Sparkline } from './charts';
import { REFERENCE, SERIES_1, SERIES_2, axisEur } from './chartScale';

// Sales performance (/sales, administrators only, phase 1 of the sales reports plan): the board's view of the sales
// team. Break-even and target first (what the owner watches, 5.12.2026), then the team's numbers, alerts, the ranking and
// the charts; each trader's name
// opens their report (/sales/<id>). Data: shared/salesApi.ts, api/_lib/sales.ts.

const SALES_API = '/api/admin/users?resource=sales';

const shortDate = (iso: string | null | undefined) => formatDay(iso, '–');
const num = (v: number | null | undefined) => (v == null ? '–' : formatNumber(Number(v)));

function SectionCard({ title, icon, note, children, className = '' }: { title: ReactNode; icon?: ReactNode; note?: ReactNode; children: ReactNode; className?: string }) {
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

function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white px-4 py-3 shadow-sm">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-gray-900 tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

/** In a grid of two columns the last tile of an odd number fills the row (phones and tablets). */
const TILES = 'grid grid-cols-2 gap-3 max-lg:[&>*:last-child:nth-child(odd)]:col-span-2';

interface PhoneRow {
  key: string | number;
  title: ReactNode;
  /** On the right of the title, e.g. the value of a contract. */
  aside?: ReactNode;
  facts?: [label: string, value: ReactNode][];
  below?: ReactNode;
}

/** A wide table on a phone: a card per row with the numbers under their labels, like the ranking. Next to a table in "hidden md:block". */
function PhoneRows({ rows, columns = 3 }: { rows: PhoneRow[]; columns?: 2 | 3 }) {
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

function Change({ value }: { value: number | null }) {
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

function AlertList({ alerts, linkTraders = true }: { alerts: SalesAlert[]; linkTraders?: boolean }) {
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

// ---------------------------------------------------------------- Board

const COLUMNS: { key: SortKey; label: string; title?: string; align?: 'right' }[] = [
  { key: 'full_name', label: 'Trader' },
  { key: 'margin', label: 'Margin', title: 'Margin of the sales transactions in the period (NutriFlow); purchases do not count', align: 'right' },
  { key: 'break_even_pct', label: 'Break-even', title: "Margin against the position's break-even for the period", align: 'right' },
  { key: 'margin_target_pct', label: 'Target', title: "Margin against the position's target for the period", align: 'right' },
  { key: 'eur', label: 'Sales', title: 'Value of the sales contracts in the period', align: 'right' },
  { key: 'contracts', label: 'Contracts', title: 'Sales contracts in the period', align: 'right' },
  { key: 'prev_eur', label: 'Before', title: 'Sales in the period of the same length before', align: 'right' },
  { key: 'change', label: 'Change', title: 'The period against the period before', align: 'right' },
  { key: 'median_eur', label: 'Median', title: 'Median contract value in the period', align: 'right' },
  { key: 'customers', label: 'Clients', title: 'Clients with a contract in the period', align: 'right' },
  { key: 'own_market_pct', label: 'Own clients', title: '% of contracts with clients assigned to the trader', align: 'right' },
  { key: 'days_since_last_contract', label: 'Last contract', title: 'Days since the last sales contract', align: 'right' },
  { key: 'emails_sent_6w', label: 'E-mails', title: 'E-mails sent in 6 weeks', align: 'right' },
  { key: 'threads_replied_pct_6w', label: 'Replied', title: "% of the trader's threads with a client's reply, 6 weeks", align: 'right' },
  { key: 'within24h_pct_6w', label: '< 24 h', title: "% of clients' e-mails answered within 24 hours, 6 weeks", align: 'right' },
  { key: 'linkedin', label: 'LinkedIn', title: 'LinkedIn connections, measured every Monday (above 500 an estimate, about ±10); below: change in 30 days', align: 'right' },
];

/** LinkedIn connections in the ranking: the count (≈ above 500), the change in 30 days, or "hidden". */
function LinkedinCell({ l }: { l: LinkedinLatest | null | undefined }) {
  if (!l) return <span className="text-gray-500">–</span>;
  const change = l.connections30d == null ? null : Number(l.connections30d);
  return (
    <span title={`Measured ${shortDate(l.checkedOn)}${l.reached500On ? ` · 500+ since ${shortDate(l.reached500On)}` : ''}`}>
      <span className={l.connections == null && !l.connections500 ? 'text-gray-400' : ''}>{linkedinLabel(l)}</span>
      {change != null && change !== 0 && (
        <span className={`block text-xs ${change > 0 ? 'text-green-700' : 'text-red-700'}`}>
          {change > 0 ? '+' : '−'}
          {Math.abs(change)} in 30 d
        </span>
      )}
    </span>
  );
}

function Ranking({ board, query }: { board: SalesBoard; query: string }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'break_even_pct', desc: true });
  const rows = useMemo(() => sortTraders(board.traders, sort.key, sort.desc), [board.traders, sort]);
  const months = board.teamMonthly.map((m) => monthLabel(m.month, true));
  const toggle = (key: SortKey) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'full_name' && key !== 'days_since_last_contract' }));
  return (
    <>
      <RankingCards rows={rows} sort={sort} onSort={setSort} noContractDays={board.thresholds.no_contract ?? 21} months={months} query={query} />
      <div className="-mx-6 hidden overflow-x-auto md:block">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-gray-100 text-xs uppercase tracking-wider text-gray-500">
            {COLUMNS.map((c) => (
              <th key={c.key} scope="col" className={`whitespace-nowrap px-3 py-2 font-semibold first:pl-6 ${c.align === 'right' ? 'text-right' : 'text-left'}`} title={c.title}>
                <button type="button" className="inline-flex items-center gap-1 hover:text-gray-900" onClick={() => toggle(c.key)} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                  {c.label}
                  {sort.key === c.key && (sort.desc ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />)}
                </button>
              </th>
            ))}
            <th scope="col" className="px-3 py-2 pr-6 text-left text-xs font-semibold text-gray-500" title={`${months[0]} – ${months[months.length - 1]}`}>
              Months
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.employee_id} className="border-b border-gray-50 last:border-0 hover:bg-gray-50">
              <td className="whitespace-nowrap px-3 py-2 pl-6">
                <Link to={withQuery(`/sales/${r.employee_id}`, query)} className="font-medium text-gray-900 hover:link">
                  {r.full_name}
                </Link>
                <div className="flex gap-1 text-xs text-gray-500">
                  {r.ict_level ?? 'Position not set'}
                  {r.email_history_gap && (
                    <Pill tone="amber" title={`E-mails only from ${shortDate(r.email_data_since)}`}>
                      short e-mail history
                    </Pill>
                  )}
                </div>
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{eur(r.margin?.eur)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" title={goalTitle(r.margin, 'breakEvenEur')}>
                {pct(targetPct(r.margin?.eur, r.margin?.breakEvenEur))}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" title={goalTitle(r.margin, 'targetEur')}>
                {pct(targetPct(r.margin?.eur, r.margin?.targetEur))}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{eur(r.eur)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(r.contracts)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-500">{eur(r.prev_eur)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right">
                <Change value={periodChange(r)} />
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{eur(r.median_eur)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(r.customers)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{pct(r.own_market_pct)}</td>
              <td className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${Number(r.days_since_last_contract) >= (board.thresholds.no_contract ?? 21) ? 'font-medium text-red-700' : ''}`}>
                {r.days_since_last_contract == null ? '–' : `${r.days_since_last_contract} d`}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(r.emails_sent_6w)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{pct(r.threads_replied_pct_6w)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{pct(r.within24h_pct_6w)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                <LinkedinCell l={r.linkedin} />
              </td>
              <td className="px-3 py-2 pr-6">
                <Sparkline values={r.monthly.map(Number)} label={`${r.full_name}: sales by month, ${months[0]} – ${months[months.length - 1]}`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

/** The ranking on a phone (decision of 3.12.2026: the table did not fit): one card per trader, sorting from a list. */
function RankingCards({
  rows,
  sort,
  onSort,
  noContractDays,
  months,
  query,
}: {
  rows: SalesBoard['traders'];
  sort: { key: SortKey; desc: boolean };
  onSort: (sort: { key: SortKey; desc: boolean }) => void;
  noContractDays: number;
  months: string[];
  query: string;
}) {
  const fact = (label: string, value: ReactNode, alert = false) => (
    <div className="min-w-0">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className={`tabular-nums ${alert ? 'font-medium text-red-700' : 'text-gray-900'}`}>{value}</dd>
    </div>
  );
  return (
    <div className="md:hidden">
      <label className="flex min-w-0 items-center gap-2 text-sm text-gray-600">
        <span className="shrink-0">Sort by</span>
        <select
          className="min-h-11 w-full min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 text-base text-gray-900"
          value={`${sort.key}:${sort.desc ? 'desc' : 'asc'}`}
          onChange={(e) => {
            const [key, dir] = e.target.value.split(':');
            onSort({ key: key as SortKey, desc: dir === 'desc' });
          }}
        >
          {COLUMNS.map((c) => {
            const lowFirst = c.key === 'full_name' || c.key === 'days_since_last_contract';
            return (
              <option key={c.key} value={`${c.key}:${lowFirst ? 'asc' : 'desc'}`}>
                {c.label}
              </option>
            );
          })}
        </select>
      </label>
      <ul className="mt-3 divide-y divide-gray-100">
        {rows.map((r, i) => (
          <li key={r.employee_id} className="py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link to={withQuery(`/sales/${r.employee_id}`, query)} className="inline-flex min-h-11 items-center font-medium text-gray-900 hover:link">
                  {i + 1}. {r.full_name}
                </Link>
                <p className="-mt-2 text-xs text-gray-500">{r.ict_level ?? 'Position not set'}</p>
              </div>
              <Sparkline values={r.monthly.map(Number)} label={`${r.full_name}: sales by month, ${months[0]} – ${months[months.length - 1]}`} />
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
              {fact('Margin', eur(r.margin?.eur, true))}
              {fact('Break-even', pct(targetPct(r.margin?.eur, r.margin?.breakEvenEur)))}
              {fact('Target', pct(targetPct(r.margin?.eur, r.margin?.targetEur)))}
              {fact('Sales', eur(r.eur, true))}
              {fact('Contracts', num(r.contracts))}
              {fact('Median', eur(r.median_eur, true))}
              {fact('Before', eur(r.prev_eur, true))}
              {fact('Change', <Change value={periodChange(r)} />)}
              {fact('Last contract', r.days_since_last_contract == null ? '–' : `${r.days_since_last_contract} d`, Number(r.days_since_last_contract) >= noContractDays)}
              {fact('Clients', num(r.customers))}
              {fact('Own clients', pct(r.own_market_pct))}
              {fact('E-mails 6 w', num(r.emails_sent_6w))}
              {fact('Replied', pct(r.threads_replied_pct_6w))}
              {fact('< 24 h', pct(r.within24h_pct_6w))}
              {fact('LinkedIn', <LinkedinCell l={r.linkedin} />)}
            </dl>
            {r.email_history_gap && (
              <p className="mt-1">
                <Pill tone="amber">short e-mail history (from {shortDate(r.email_data_since)})</Pill>
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamTrend({ board }: { board: SalesBoard }) {
  const points = board.teamMonthly.map((m) => ({
    label: monthLabel(m.month),
    value: Number(m.eur),
    tooltip: (
      <>
        <p className="font-medium">{monthLabel(m.month, true)}</p>
        <p>{eur(m.eur)}</p>
        <p className="text-gray-500">{m.contracts} contracts</p>
      </>
    ),
  }));
  return <BarChart points={points} format={axisEur} ariaLabel="Team sales by month, EUR" />;
}

function ActivityScatter({ board }: { board: SalesBoard }) {
  const points = board.traders
    .filter((t) => t.emails_sent_6w != null && t.threads_replied_pct_6w != null)
    .map((t) => ({
      id: String(t.employee_id),
      name: t.full_name.split(' ')[0],
      x: Number(t.emails_sent_6w),
      y: Number(t.threads_replied_pct_6w),
      tooltip: (
        <>
          <p className="font-medium">{t.full_name}</p>
          <p>{num(t.emails_sent_6w)} e-mails sent</p>
          <p>{pct(t.threads_replied_pct_6w)} of threads with a client's reply</p>
          <p className="text-gray-500">{eur(t.eur)} in the period</p>
        </>
      ),
    }));
  if (!points.length) return <EmptyState>No e-mail data yet.</EmptyState>;
  return <Scatter points={points} xLabel="E-mails sent, last 6 weeks" yLabel="Threads with a reply" ariaLabel="E-mails sent against the share of threads with a client's reply, per trader" />;
}

function Concentration({ board }: { board: SalesBoard }) {
  const rows = board.concentration.slice(0, 10);
  if (!rows.length) return <EmptyState>No contracts in this period.</EmptyState>;
  return (
    <ul className="space-y-2.5">
      {rows.map((c) => (
        <li key={c.customer_id} className="text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-gray-900" title={c.customer_name}>
              {c.rank}. {c.customer_name}
              {c.traders > 1 && (
                <Pill tone="amber" className="ml-2" title={c.trader_names ?? undefined}>
                  {c.traders} traders
                </Pill>
              )}
            </span>
            <span className="shrink-0 tabular-nums text-gray-600">
              {pct(c.share_pct, 1)} <span className="text-gray-500">· total {pct(c.cumulative_pct, 0)}</span>
            </span>
          </div>
          <ShareBar value={Number(c.share_pct)} label={`${c.customer_name}: ${pct(c.share_pct, 1)} of the team's sales`} />
          <p className="mt-0.5 text-xs text-gray-500">
            {eur(c.eur)} · {c.contracts} contracts{c.trader_names ? ` · ${c.trader_names}` : ''}
          </p>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- customer inquiries (sales case history)

const hours = (v: number | null | undefined) => (v == null ? '–' : `${formatNumber(Number(v))} h`);
const share = (part: number, whole: number) => {
  const p = sharePct(part, whole);
  return p == null ? '–' : `${p}%`;
};
const INQUIRY_NOTE =
  'One row per need of a client, across threads and mailboxes (the sales case history). Inquiries count in the period they arrived in.';

function InquiryKpis({ stats, label }: { stats: InquiryStats; label?: string }) {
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

function ReasonPills({ reasons, limit }: { reasons: Record<string, number>; limit?: number }) {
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

function InquiriesBoard({ board, query }: { board: SalesBoard; query: string }) {
  const inq = board.inquiries;
  if (!inq) return <ErrorNote>The customer inquiries could not be read. Try again in a moment.</ErrorNote>;
  if (!inq.team || !inq.traders.length) return <EmptyState>No customer inquiries in this period (the mail history starts {shortDate(inq.dataSince)}).</EmptyState>;
  const inRanking = new Set(board.traders.map((t) => Number(t.employee_id)));
  return (
    <div className="space-y-4">
      <InquiryKpis stats={inq.team} label="Inquiries (everyone)" />
      <PhoneRows
        rows={inq.traders.map((t) => ({
          key: t.employeeId,
          title: inRanking.has(Number(t.employeeId)) ? (
            <Link to={withQuery(`/sales/${t.employeeId}`, query)} className="inline-flex min-h-11 items-center hover:link">
              {t.fullName}
            </Link>
          ) : (
            <span className="inline-flex min-h-11 items-center font-normal text-gray-700">{t.fullName}</span>
          ),
          facts: [
            ['Inquiries', t.inquiries],
            ['Replied', `${share(t.replied, t.inquiries)} · ${hours(t.medianReplyH)}`],
            ['Offer', `${share(t.offers, t.inquiries)} · ${hours(t.medianOfferH)}`],
            ['Contracts', t.contracts],
            ['Waiting for us', t.waitingOnUs],
          ],
          below: Object.keys(t.reasons ?? {}).length ? (
            <>
              <p className="mb-1 text-xs text-gray-500">No contract because</p>
              <ReasonPills reasons={t.reasons} limit={3} />
            </>
          ) : undefined,
        }))}
      />
      <div className="-mx-6 hidden overflow-x-auto md:block">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 text-xs uppercase tracking-wider text-gray-500">
              <th scope="col" className="px-3 py-2 pl-6 text-left font-semibold" title="Who answered first; without an answer: the owner of the client in HubSpot">Person</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Inquiries</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold" title="Share with any reply from us, and the median time to the first reply">Replied</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold" title="Share with an offer, and the median time from the inquiry to the first offer">Offer</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Contracts</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold" title="Open inquiries where the last e-mail is the client's">Waiting for us</th>
              <th scope="col" className="px-3 py-2 pr-6 text-left font-semibold" title="Why there is no contract (assessed by AI from the e-mail summaries), most frequent first">No contract because</th>
            </tr>
          </thead>
          <tbody>
            {inq.traders.map((t) => (
              <tr key={t.employeeId} className="border-b border-gray-50 last:border-0">
                <td className="whitespace-nowrap px-3 py-2 pl-6">
                  {inRanking.has(Number(t.employeeId)) ? (
                    <Link to={withQuery(`/sales/${t.employeeId}`, query)} className="font-medium text-gray-900 hover:link">
                      {t.fullName}
                    </Link>
                  ) : (
                    <span className="text-gray-700">{t.fullName}</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{t.inquiries}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                  {share(t.replied, t.inquiries)} <span className="text-gray-500">· {hours(t.medianReplyH)}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                  {share(t.offers, t.inquiries)} <span className="text-gray-500">· {hours(t.medianOfferH)}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{t.contracts}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{t.waitingOnUs}</td>
                <td className="px-3 py-2 pr-6">
                  <ReasonPills reasons={t.reasons} limit={3} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {inq.unassigned > 0 && (
        <p className="text-xs text-gray-500">
          {inq.unassigned} more {inq.unassigned === 1 ? 'inquiry has' : 'inquiries have'} no reply and no owner of the client in HubSpot.
        </p>
      )}
    </div>
  );
}

function TraderInquiriesCard({ data }: { data: NonNullable<SalesTrader['inquiries']> }) {
  const own = data.own;
  return (
    <SectionCard title="Customer inquiries" icon={<Inbox size={18} className="text-gray-400" aria-hidden="true" />} note={INQUIRY_NOTE}>
      {!own ? (
        <EmptyState>No customer inquiries in this period (the mail history starts {shortDate(data.dataSince)}).</EmptyState>
      ) : (
        <div className="space-y-5">
          <InquiryKpis stats={own} />
          {data.team && (
            <p className="text-xs text-gray-500">
              Everyone: {share(data.team.replied, data.team.inquiries)} replied, first reply after {hours(data.team.medianReplyH)}, offer after{' '}
              {hours(data.team.medianOfferH)} (medians).
            </p>
          )}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-gray-900">No contract because</h3>
            <ReasonPills reasons={own.reasons} />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-semibold text-gray-900">Waiting for our reply</h3>
              {data.waiting.length ? (
                <ul className="divide-y divide-gray-50 text-sm">
                  {data.waiting.map((w, i) => (
                    <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                      <span className="min-w-0">
                        <span className="block truncate text-gray-900">{w.customer}</span>
                        <span className="block truncate text-xs text-gray-500">
                          {w.product || 'Product not named'} · {inquiryStage(w.stage)} · from {shortDate(w.openedAt)}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums text-gray-700">{formatNumber(Math.round(Number(w.daysSinceLast)))} d</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState>Nothing is waiting for a reply.</EmptyState>
              )}
            </div>
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-semibold text-gray-900">Closed without a contract</h3>
              {data.lost.length ? (
                <ul className="divide-y divide-gray-50 text-sm">
                  {data.lost.map((l, i) => (
                    <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                      <span className="min-w-0">
                        <span className="block truncate text-gray-900">{l.customer}</span>
                        <span className="block truncate text-xs text-gray-500">
                          {l.product || 'Product not named'} · {inquiryStage(l.stage)} · {shortDate(l.openedAt)}
                        </span>
                      </span>
                      <Pill tone={l.reason === 'we_did_not_reply' ? 'amber' : 'muted'} title={l.confidence ? `Confidence: ${l.confidence}` : undefined}>
                        {inquiryReason(l.reason)}
                      </Pill>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState>No closed inquiries in this period.</EmptyState>
              )}
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

function ApexTable({ board }: { board: SalesBoard }) {
  const inRanking = new Set(board.traders.map((t) => t.employee_id));
  const rows = board.apex.filter((a) => inRanking.has(a.employeeId));
  if (!rows.length) return <EmptyState>No Apex proposals in this period.</EmptyState>;
  return (
    <>
    <PhoneRows
      columns={2}
      rows={rows.map((a) => ({
        key: a.employeeId,
        title: a.fullName,
        facts: [
          ['Proposals', a.proposals],
          ['Reacted', `${a.withReaction} (${pct((100 * a.withReaction) / Math.max(a.proposals, 1))})`],
          ['Client bought', a.boughtAny],
          ['Same product', a.boughtSameProduct],
        ],
      }))}
    />
    <div className="-mx-6 hidden overflow-x-auto md:block">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-gray-100 text-xs uppercase tracking-wider text-gray-500">
            <th scope="col" className="px-3 py-2 pl-6 text-left font-semibold">Trader</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">Proposals</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold" title="The trader reacted to the proposal">Reacted</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold" title="The client signed any sales contract within 30 days">Client bought</th>
            <th scope="col" className="px-3 py-2 pr-6 text-right font-semibold" title="A sales contract for the same product within 30 days">Same product</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.employeeId} className="border-b border-gray-50 last:border-0">
              <td className="px-3 py-2 pl-6">{a.fullName}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{a.proposals}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                {a.withReaction} <span className="text-gray-500">({pct((100 * a.withReaction) / Math.max(a.proposals, 1))})</span>
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{a.boughtAny}</td>
              <td className="whitespace-nowrap px-3 py-2 pr-6 text-right tabular-nums">{a.boughtSameProduct}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

function IctLevels({ board }: { board: SalesBoard }) {
  const set = (v: number | null | undefined) => (v == null ? <span className="text-gray-500">not set</span> : num(v));
  return (
    <>
      <PhoneRows
        rows={board.ictLevels.map((l) => ({
          key: l.level,
          title: l.level,
          facts: [
            ['Calls / day', set(l.calls_per_day)],
            ['Meetings / month', meetingsLabel(l.meetings_in_person ?? null, l.meetings_video ?? null) ?? set(null)],
            ['Customers / quarter', set(l.active_customers_q)],
            ['Transactions / quarter', set(l.transactions_q)],
            ['Break-even / quarter', l.break_even_eur_q == null ? set(null) : eur(l.break_even_eur_q)],
            ['Target / quarter', l.target_eur_q == null ? set(null) : eur(l.target_eur_q)],
          ],
        }))}
        columns={2}
      />
      <div className="-mx-6 hidden overflow-x-auto md:block">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 text-xs uppercase tracking-wider text-gray-500">
              <th scope="col" className="px-3 py-2 pl-6 text-left font-semibold">Position</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Calls / day</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Meetings / month</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Active customers / quarter</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Transactions / quarter</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold" title="The result that covers the trader's cost, per quarter">Break-even / quarter</th>
              <th scope="col" className="px-3 py-2 pr-6 text-right font-semibold">Target / quarter</th>
            </tr>
          </thead>
          <tbody>
            {board.ictLevels.map((l) => (
              <tr key={l.level} className="border-b border-gray-50 last:border-0">
                <td className="px-3 py-2 pl-6 font-medium text-gray-900">{l.level}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{set(l.calls_per_day)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{meetingsLabel(l.meetings_in_person ?? null, l.meetings_video ?? null) ?? set(null)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{set(l.active_customers_q)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{set(l.transactions_q)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{l.break_even_eur_q == null ? set(null) : eur(l.break_even_eur_q)}</td>
                <td className="whitespace-nowrap px-3 py-2 pr-6 text-right tabular-nums">{l.target_eur_q == null ? set(null) : eur(l.target_eur_q)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-gray-500">
        Calls and meetings are counted monthly (meetings: in person or video), customers, transactions and the result quarterly. Calls will come from Phone calls
        analyser, meetings are entered by hand. Pay and commission are set under Settings.
      </p>
    </>
  );
}

/** "12 300 EUR of 14 409 EUR" for a column's tooltip. */
function goalTitle(m: TraderMargin | undefined, goal: 'breakEvenEur' | 'targetEur'): string {
  if (!m) return 'No margin data';
  if (m[goal] == null) return 'Position not set';
  return `${eur(m.eur)} of ${eur(m[goal])} (${goal === 'breakEvenEur' ? 'break-even' : 'target'} for the period)`;
}

/** The quarter's forecast of one trader: "Q4 2026 forecast: 130% of break-even" or why there is none. */
function forecastLine(pace: QuarterPace | null | undefined, employeeId: number): string | null {
  const p = pace?.traders.find((t) => t.employeeId === employeeId);
  if (!pace || !p) return null;
  const q = quarterLabel(pace.quarterFrom);
  if (p.breakEvenEur == null) return `${q}: position not set`;
  if (pace.dayOfQuarter < FORECAST_FROM_DAY) return `${q}: forecast from day ${FORECAST_FROM_DAY} (day ${pace.dayOfQuarter} now)`;
  const forecast = quarterForecast(p.eur, pace.dayOfQuarter, pace.daysInQuarter);
  return `${q} at this pace: ${pct(targetPct(forecast, p.breakEvenEur))} of break-even, ${pct(targetPct(forecast, p.targetEur))} of target`;
}

const syncedNote = (at: string | null | undefined) =>
  at ? `Margins from NutriFlow as of ${formatDayTime(at)}` : 'Margins from NutriFlow are not copied yet';

/**
 * Break-even and target (owner's decision of 5.12.2026: he watches 100% break-even, when each trader starts earning
 * their own cost). The margin of the period against the goals of the positions prorated to the period, one bar per
 * trader, and the quarter's forecast.
 */
function BreakEven({ data, query }: { data: SalesBoard; query: string }) {
  const m = data.margin;
  const rows = [...data.traders].sort((a, b) => (targetPct(b.margin?.eur, b.margin?.breakEvenEur) ?? -1) - (targetPct(a.margin?.eur, a.margin?.breakEvenEur) ?? -1));
  const commissionPct = data.purchaseCommissionPct ?? null;
  return (
    <SectionCard title="Break-even and target" icon={<Gauge size={18} className="text-[#CC1F1F]" aria-hidden="true" />} note={<GoalLegend />}>
      {!m ? (
        <EmptyState>No margin data yet.</EmptyState>
      ) : (
        <>
          <div className={`${TILES} lg:grid-cols-4`}>
            <Kpi label="Margin" value={eur(m.eur, true)} sub={<>before {eur(m.prevEur, true)} · <Change value={m.prevEur > 0 ? (100 * (m.eur - m.prevEur)) / m.prevEur : null} /></>} />
            <Kpi
              label="Break-even"
              value={pct(targetPct(m.eurWithPosition, m.breakEvenEur))}
              sub={m.breakEvenEur ? `${eur(m.eurWithPosition, true)} of ${eur(m.breakEvenEur, true)}` : 'Set the positions'}
            />
            <Kpi label="Target" value={pct(targetPct(m.eurWithPosition, m.targetEur))} sub={m.targetEur ? `of ${eur(m.targetEur, true)}` : 'Set the positions'} />
            <Kpi
              label="Purchases (outside target)"
              value={eur(m.purchaseEur, true)}
              sub={commissionPct == null ? 'margin' : `margin · ${pct(commissionPct)} = ${eur(purchaseCommission(m.purchaseEur, commissionPct), true)}`}
            />
          </div>
          <ul className="mt-4 divide-y divide-gray-100">
            {rows.map((r) => {
              const g = r.margin;
              const forecast = forecastLine(data.pace, r.employee_id);
              return (
                <li key={r.employee_id} className="py-3">
                  <div className="flex flex-col gap-x-3 gap-y-1 sm:flex-row sm:items-baseline sm:justify-between">
                    <Link to={withQuery(`/sales/${r.employee_id}`, query)} className="font-medium text-gray-900 hover:link">
                      {r.full_name}
                    </Link>
                    <span className="text-sm tabular-nums text-gray-900">
                      <span className="font-semibold">{pct(targetPct(g?.eur, g?.breakEvenEur))}</span> of break-even
                      <span className="text-gray-500"> · {pct(targetPct(g?.eur, g?.targetEur))} of target</span>
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <GoalBar
                      value={Number(g?.eur ?? 0)}
                      breakEven={g?.breakEvenEur == null ? null : Number(g.breakEvenEur)}
                      target={g?.targetEur == null ? null : Number(g.targetEur)}
                      label={`${r.full_name}: margin ${eur(g?.eur)}, break-even ${eur(g?.breakEvenEur)}, target ${eur(g?.targetEur)}`}
                    />
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {eur(g?.eur)} of {g?.breakEvenEur == null ? 'no break-even (position not set)' : `${eur(g.breakEvenEur)} break-even · ${eur(g.targetEur)} target`}
                    {r.ict_level ? ` · ${r.ict_level}` : ''}
                    {forecast ? ` · ${forecast}` : ''}
                  </p>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-gray-500">
            Margin of the sales transactions by the date of the sales invoice; purchases do not count. Break-even and target per position and quarter
            (Settings), prorated to the period: a month is a third of the quarter. {syncedNote(m.syncedAt)}, every hour.
          </p>
        </>
      )}
    </SectionCard>
  );
}

function TeamMargin({ board }: { board: SalesBoard }) {
  // The team's monthly break-even: a third of the quarterly break-even of every trader in the ranking with a position.
  const monthlyBreakEven = board.pace?.traders.reduce((sum, t) => sum + (t.breakEvenEur == null ? 0 : Number(t.breakEvenEur) / 3), 0) || null;
  const points = board.teamMonthly.map((m) => ({
    label: monthLabel(m.month),
    value: Number(m.marginEur ?? 0),
    reference: monthlyBreakEven,
    tooltip: (
      <>
        <p className="font-medium">{monthLabel(m.month, true)}</p>
        <p>Margin {eur(m.marginEur ?? 0)}</p>
        {monthlyBreakEven != null && <p className="text-gray-500">Break-even of today's positions: {eur(monthlyBreakEven)}</p>}
      </>
    ),
  }));
  return <BarChart points={points} format={axisEur} ariaLabel="Team margin by month against the team's monthly break-even, EUR" />;
}

/** Settings (pay, targets, thresholds) are for administrators; people with "Sales performance" only read. */
const useIsAdmin = () => useAuth((s) => s.user?.role === 'admin');

function Board() {
  const { query, apiQuery } = usePeriod();
  const { data, error } = useApi<SalesBoard>(`${SALES_API}${apiQuery}`);
  const shown = data?.period ?? null;
  return (
    <div className="space-y-6">
      <PeriodPicker shown={shown} />
      {error ? <ErrorNote>{error}</ErrorNote> : !data ? <Loading /> : <BoardBody data={data} query={query} />}
    </div>
  );
}

function BoardBody({ data, query }: { data: SalesBoard; query: string }) {
  const admin = useIsAdmin();
  const team = data.team;
  return (
    <>
      <BreakEven data={data} query={query} />

      <div className={`${TILES} lg:grid-cols-5`}>
        <Kpi label="Sales" value={eur(team?.eur, true)} sub={`${num(team?.contracts)} contracts`} />
        <Kpi
          label="vs the period before"
          value={<Change value={team ? periodChange(team) : null} />}
          sub={`${eur(team?.prev_eur, true)} · ${num(team?.prev_contracts)} contracts`}
        />
        <Kpi label="Median contract" value={eur(team?.median_eur, true)} sub={`${num(team?.customers)} clients`} />
        <Kpi label="Top 3 clients" value={pct(team?.top3_customers_pct)} sub="of the value" />
        <Kpi label="With own clients" value={pct(team?.own_market_pct)} sub="% of contracts" />
      </div>

      <SectionCard title="Alerts" icon={<AlertTriangle size={18} className="text-[#CC1F1F]" aria-hidden="true" />} note={`${data.alerts.length} now`}>
        <AlertList alerts={data.alerts} />
      </SectionCard>

      <SectionCard
        title="Team margin by month"
        note={
          <Legend
            items={[
              { label: 'Margin', color: SERIES_1 },
              { label: 'Break-even', color: REFERENCE, dashed: true },
            ]}
          />
        }
      >
        <TeamMargin board={data} />
      </SectionCard>

      <SectionCard title="Team sales by month" note="Sales contracts of the traders in the ranking, EUR">
        <TeamTrend board={data} />
      </SectionCard>

      <SectionCard title="Ranking" note={
          <>
            {data.traders.length} traders<span className="hidden md:inline"> · sort by any column</span> · click a name for the report
          </>
        }>
        <Ranking board={data} query={query} />
      </SectionCard>

      <SectionCard title="Activity and effectiveness" icon={<Mail size={18} className="text-gray-400" aria-hidden="true" />} note="E-mails, last 6 weeks">
        <ActivityScatter board={data} />
      </SectionCard>

      <SectionCard title="Customer inquiries" icon={<Inbox size={18} className="text-gray-400" aria-hidden="true" />} note={INQUIRY_NOTE}>
        <InquiriesBoard board={data} query={query} />
      </SectionCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Biggest clients" note="Share of all sales in the period">
          <Concentration board={data} />
        </SectionCard>
        <SectionCard title="Apex proposals" note="Sent in the period">
          <ApexTable board={data} />
        </SectionCard>
      </div>

      <SectionCard
        title="Positions and KPIs"
        note={
          admin ? (
            <Link to="/sales/settings" className="link">
              Edit in Settings
            </Link>
          ) : undefined
        }
      >
        <IctLevels board={data} />
      </SectionCard>

      <p className="flex items-start gap-2 text-xs text-gray-500">
        <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          Sales contracts (S) only, by the date they were created; values in EUR. Clients are assigned to traders ({data.ownership.customers} clients,{' '}
          {data.ownership.auto} set automatically from the last 12 months' contracts, {data.ownership.toReview} bought from several traders and need a
          check); countries are for information only. Until 1 January 2027 the numbers include the old intranet's contracts; margins before 2027 are shown
          by the 2027 rules for comparison. Data as of{' '}
          {formatDayTime(data.generatedAt)}. Alerts and e-mails do not depend on the period.
        </span>
      </p>
    </>
  );
}

// ---------------------------------------------------------------- One trader

function TraderReport() {
  const id = traderIdOf(useParams().id);
  const { query, apiQuery } = usePeriod();
  const { data, error } = useApi<SalesTrader>(`${SALES_API}&trader=${id ?? 'x'}${apiQuery}`);
  const header = (name?: string, sub?: ReactNode) => (
    <>
      <PageHeader title={name ?? 'Trader report'} icon={BarChart3} trail={[HOME, { to: withQuery('/sales', query), label: 'Sales performance' }]} facts>
        {sub}
      </PageHeader>
      <PeriodPicker shown={data?.period ?? null} />
    </>
  );
  if (error) return <div className="space-y-6">{header()}<ErrorNote>{error}</ErrorNote></div>;
  if (!data) return <div className="space-y-6">{header()}<Loading /></div>;
  const s = data.summary as TraderRow | null;
  if (!s) return <div className="space-y-6">{header()}<EmptyState card>No data for this person.</EmptyState></div>;

  const monthly = data.monthly.map((m) => ({
    label: monthLabel(m.month),
    value: Number(m.eur),
    reference: m.teamAvgEur == null ? null : Number(m.teamAvgEur),
    tooltip: (
      <>
        <p className="font-medium">{monthLabel(m.month, true)}</p>
        <p>
          {s.full_name.split(' ')[0]}: {eur(m.eur)} ({m.contracts} contracts)
        </p>
        <p className="text-gray-500">Team average: {eur(m.teamAvgEur)}</p>
        {m.targetEur != null && <p className="text-gray-500">Target: {eur(m.targetEur)}</p>}
      </>
    ),
  }));
  const weeks = data.emailWeekly;
  const marginMonthly = data.monthly.map((m) => ({
    label: monthLabel(m.month),
    value: Number(m.marginEur ?? 0),
    reference: m.breakEvenEur == null ? null : Number(m.breakEvenEur),
    tooltip: (
      <>
        <p className="font-medium">{monthLabel(m.month, true)}</p>
        <p>Margin {eur(m.marginEur ?? 0)}</p>
        {m.breakEvenEur != null && <p className="text-gray-500">Break-even: {eur(m.breakEvenEur)}</p>}
      </>
    ),
  }));

  return (
    <div className="space-y-6">
      {header(
        s.full_name,
        <>
          {s.ict_level ?? 'Position not set'} · {data.ownedCustomers} assigned clients{s.territory ? ` · countries: ${s.territory}` : ''}
        </>,
      )}

      <div className={`${TILES} lg:grid-cols-6`}>
        <Kpi label="Sales" value={eur(s.eur, true)} sub={`team median ${eur(data.teamMedianEur, true)}`} />
        <Kpi label="Contracts" value={num(s.contracts)} sub={`median ${eur(s.median_eur, true)}`} />
        <Kpi label="vs the period before" value={<Change value={periodChange(s)} />} sub={`${eur(s.prev_eur, true)} · ${num(s.prev_contracts)} contracts`} />
        <Kpi label="Clients" value={num(s.customers)} sub={`${pct(s.own_market_pct)} of contracts with own clients`} />
        <Kpi label="Last contract" value={s.days_since_last_contract == null ? '–' : `${s.days_since_last_contract} days ago`} sub={shortDate(s.last_contract_at)} />
        <Kpi label="Answered within 24 h" value={pct(s.within24h_pct_6w)} sub={`median ${s.median_reply_h_6w == null ? '–' : `${s.median_reply_h_6w} h`}, 6 weeks`} />
      </div>

      {data.alerts.length > 0 && (
        <SectionCard title="Alerts" icon={<AlertTriangle size={18} className="text-[#CC1F1F]" aria-hidden="true" />}>
          <AlertList alerts={data.alerts} linkTraders={false} />
        </SectionCard>
      )}

      <TraderBreakEven data={data} name={s.full_name} />

      <SectionCard
        title="Margin by month"
        note={
          <Legend
            items={[
              { label: s.full_name, color: SERIES_1 },
              { label: 'Break-even', color: REFERENCE, dashed: true },
            ]}
          />
        }
      >
        <BarChart points={marginMonthly} format={axisEur} ariaLabel={`${s.full_name}: margin by month against the monthly break-even, EUR`} />
      </SectionCard>

      <SectionCard title="Sales by month" note={<Legend items={[{ label: s.full_name, color: SERIES_1 }, { label: 'Team average', color: REFERENCE, dashed: true }]} />}>
        <BarChart points={monthly} format={axisEur} ariaLabel={`${s.full_name}: sales by month against the team average, EUR`} />
      </SectionCard>

      <SectionCard
        title="E-mails by week"
        icon={<Mail size={18} className="text-gray-400" aria-hidden="true" />}
        note={
          <Legend
            items={[
              { label: 'Threads with a reply', color: SERIES_1 },
              { label: 'Answered within 24 h', color: SERIES_2 },
            ]}
          />
        }
      >
        {s.email_history_gap && <p className="mb-2 text-xs text-amber-800">E-mails are collected only from {shortDate(s.email_data_since)}.</p>}
        {weeks.length ? (
          <PercentLines
            labels={weeks.map((w) => shortDate(w.week_start).replace(/ \d{4}$/, ''))}
            series={[
              { name: 'Threads with a reply', color: SERIES_1, values: weeks.map((w) => (w.replied_pct == null ? null : Number(w.replied_pct))) },
              { name: 'Answered within 24 h', color: SERIES_2, values: weeks.map((w) => (w.within24h_pct == null ? null : Number(w.within24h_pct))) },
            ]}
            ariaLabel="Share of threads with a client's reply and of clients' e-mails answered within 24 hours, by week"
            tooltip={(i) => (
              <>
                <p className="font-medium">Week of {shortDate(weeks[i].week_start)}</p>
                <p>
                  {weeks[i].sent} sent · {pct(weeks[i].replied_pct)} threads replied
                </p>
                <p>
                  {weeks[i].customer_msgs} client e-mails · {pct(weeks[i].within24h_pct)} answered within 24 h
                </p>
              </>
            )}
          />
        ) : (
          <EmptyState>No e-mails in the last 12 weeks.</EmptyState>
        )}
      </SectionCard>

      {data.inquiries && <TraderInquiriesCard data={data.inquiries} />}

      {data.linkedin && <LinkedinCard data={data.linkedin} name={s.full_name} />}

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Clients" note="In the period">
          {data.customers.length ? (
            <ul className="space-y-2.5">
              {data.customers.slice(0, 12).map((c) => (
                <li key={`${c.customerId}-${c.name}`} className="text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-gray-900" title={c.name ?? undefined}>
                      {c.name ?? 'Unknown client'} {c.country && <span className="text-xs text-gray-500">{c.country}</span>}
                      {!c.owned && (
                        <Pill tone="muted" className="ml-2" title="The client is assigned to another trader or to nobody">
                          not assigned
                        </Pill>
                      )}
                    </span>
                    <span className="shrink-0 tabular-nums text-gray-600">{pct(c.sharePct, 1)}</span>
                  </div>
                  <ShareBar value={Number(c.sharePct)} label={`${c.name}: ${pct(c.sharePct, 1)} of the trader's sales`} />
                  <p className="mt-0.5 text-xs text-gray-500">
                    {eur(c.eur)} · {c.contracts} contracts · last {shortDate(c.lastAt)}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState>No sales contracts in this period.</EmptyState>
          )}
        </SectionCard>
        <SectionCard title="Apex proposals" note="Sent in the period">
          {data.apex.length ? (
            <ul className="divide-y divide-gray-100 text-sm">
              {data.apex.slice(0, 12).map((a, i) => (
                <li key={i} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-gray-900">{a.company ?? '–'}</p>
                    <p className="truncate text-xs text-gray-500">
                      {a.product ?? '–'} · {shortDate(a.sentAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                    {a.reaction ? <Pill tone="blue">{a.reaction}</Pill> : <Pill tone="muted">no reaction</Pill>}
                    {a.boughtSameProduct ? <Pill tone="green">bought it</Pill> : a.boughtAny ? <Pill tone="gray">bought other</Pill> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState>No Apex proposals in this period.</EmptyState>
          )}
        </SectionCard>
      </div>

      <SectionCard
        title="Contracts"
        note={data.contractsTotal > data.contracts.length ? `The newest ${data.contracts.length} of ${data.contractsTotal}` : 'Newest first'}
      >
        {data.contracts.length ? (
          <>
          <PhoneRows
            rows={data.contracts.map((c) => ({
              key: c.contractId,
              title: (
                <>
                  {c.contractId}
                  {!c.newIntranet && <span className="ml-1 text-xs font-normal text-gray-500">old</span>}
                </>
              ),
              aside: eur(c.eur),
              below: (
                <>
                  <p className="text-gray-900">
                    {c.customer ?? '–'} {c.country && <span className="text-xs text-gray-500">{c.country}</span>}
                  </p>
                  <p className="text-xs text-gray-500">
                    {[shortDate(c.closedOn), c.kg == null ? null : `${num(Math.round(Number(c.kg)))} kg`, c.products].filter(Boolean).join(' · ')}
                  </p>
                </>
              ),
            }))}
          />
          <div className="-mx-6 hidden overflow-x-auto md:block">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-xs uppercase tracking-wider text-gray-500">
                  <th scope="col" className="px-3 py-2 pl-6 text-left font-semibold">Contract</th>
                  <th scope="col" className="px-3 py-2 text-left font-semibold">Date</th>
                  <th scope="col" className="px-3 py-2 text-left font-semibold">Client</th>
                  <th scope="col" className="hidden px-3 py-2 text-left font-semibold sm:table-cell">Products</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">kg</th>
                  <th scope="col" className="px-3 py-2 pr-6 text-right font-semibold">Value</th>
                </tr>
              </thead>
              <tbody>
                {data.contracts.map((c) => (
                  <tr key={c.contractId} className="border-b border-gray-50 last:border-0">
                    <td className="whitespace-nowrap px-3 py-2 pl-6 font-medium text-gray-900">
                      {c.contractId}
                      {!c.newIntranet && <span className="ml-1 text-xs font-normal text-gray-500" title="From the old intranet">old</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">{shortDate(c.closedOn)}</td>
                    <td className="px-3 py-2">
                      {c.customer ?? '–'} {c.country && <span className="text-xs text-gray-500">{c.country}</span>}
                    </td>
                    <td className="hidden max-w-xs truncate px-3 py-2 text-gray-600 sm:table-cell" title={c.products ?? undefined}>
                      {c.products ?? '–'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(c.kg == null ? null : Math.round(Number(c.kg)))}</td>
                    <td className="whitespace-nowrap px-3 py-2 pr-6 text-right tabular-nums">{eur(c.eur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        ) : (
          <EmptyState>No sales contracts in this period.</EmptyState>
        )}
      </SectionCard>
    </div>
  );
}

/** The trader's break-even and target: the period, the quarter so far with the forecast, and purchases. */
function TraderBreakEven({ data, name }: { data: SalesTrader; name: string }) {
  const m = data.margin;
  if (!m) return null;
  const pace = data.pace;
  const p = pace?.traders[0];
  const forecast = pace && p ? quarterForecast(p.eur, pace.dayOfQuarter, pace.daysInQuarter) : null;
  const early = pace ? pace.dayOfQuarter < FORECAST_FROM_DAY : true;
  const commission = purchaseCommission(m.purchaseEur, data.purchaseCommissionPct);
  return (
    <SectionCard title="Break-even and target" icon={<Gauge size={18} className="text-[#CC1F1F]" aria-hidden="true" />} note={<GoalLegend />}>
      <div className={`${TILES} lg:grid-cols-4`}>
        <Kpi label="Margin" value={eur(m.eur, true)} sub={<>before {eur(m.prevEur, true)} · <Change value={m.prevEur > 0 ? (100 * (m.eur - m.prevEur)) / m.prevEur : null} /></>} />
        <Kpi label="Break-even" value={pct(targetPct(m.eur, m.breakEvenEur))} sub={m.breakEvenEur == null ? 'Position not set' : `of ${eur(m.breakEvenEur, true)}`} />
        <Kpi label="Target" value={pct(targetPct(m.eur, m.targetEur))} sub={m.targetEur == null ? 'Position not set' : `of ${eur(m.targetEur, true)}`} />
        <Kpi
          label="Purchases (outside target)"
          value={eur(m.purchaseEur, true)}
          sub={commission == null ? 'margin' : `margin · ${pct(data.purchaseCommissionPct)} = ${eur(commission, true)}`}
        />
      </div>
      <div className="mt-4">
        <GoalBar
          value={Number(m.eur)}
          breakEven={m.breakEvenEur == null ? null : Number(m.breakEvenEur)}
          target={m.targetEur == null ? null : Number(m.targetEur)}
          label={`${name}: margin ${eur(m.eur)} in the period, break-even ${eur(m.breakEvenEur)}, target ${eur(m.targetEur)}`}
        />
        <p className="mt-1 text-xs text-gray-500">The chosen period: {num(m.transactions)} sales transactions. Break-even and target prorated to the period.</p>
      </div>
      {pace && p && (
        <div className="mt-4 border-t border-gray-100 pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="font-medium text-gray-900">
              {quarterLabel(pace.quarterFrom)} so far <span className="font-normal text-gray-500">· day {pace.dayOfQuarter} of {pace.daysInQuarter}</span>
            </p>
            <p className="text-sm tabular-nums text-gray-900">
              <span className="font-semibold">{pct(targetPct(p.eur, p.breakEvenEur))}</span> of break-even
              <span className="text-gray-500"> · {pct(targetPct(p.eur, p.targetEur))} of target</span>
            </p>
          </div>
          <div className="mt-1.5">
            <GoalBar
              value={Number(p.eur)}
              breakEven={p.breakEvenEur == null ? null : Number(p.breakEvenEur)}
              target={p.targetEur == null ? null : Number(p.targetEur)}
              label={`${name}: margin ${eur(p.eur)} in ${quarterLabel(pace.quarterFrom)} so far, break-even ${eur(p.breakEvenEur)}, target ${eur(p.targetEur)}`}
            />
          </div>
          <p className="mt-1 text-xs text-gray-500">
            {eur(p.eur)} of {p.breakEvenEur == null ? 'no break-even (position not set)' : `${eur(p.breakEvenEur)} break-even · ${eur(p.targetEur)} target for the quarter`}
            {p.breakEvenEur != null &&
              (early
                ? ` · forecast from day ${FORECAST_FROM_DAY}`
                : ` · at this pace ${eur(forecast)} on ${shortDate(pace.quarterTo)}: ${pct(targetPct(forecast, p.breakEvenEur))} of break-even, ${pct(targetPct(forecast, p.targetEur))} of target`)}
          </p>
        </div>
      )}
      <p className="mt-3 text-xs text-gray-500">
        Margin of the sales transactions (NutriFlow) by the date of the sales invoice; purchases do not count towards the target. {syncedNote(m.syncedAt)}.
      </p>
    </SectionCard>
  );
}

/** LinkedIn connections of the trader: the latest measurement and the weekly history (newest first). */
function LinkedinCard({ data, name }: { data: NonNullable<SalesTrader['linkedin']>; name: string }) {
  const l = data.latest;
  const history = [...data.history].reverse().slice(0, 12);
  const counts = data.history.map((p) => linkedinCount(p)).filter((v): v is number => v != null);
  return (
    <SectionCard
      title="LinkedIn"
      icon={<Users size={18} className="text-gray-400" aria-hidden="true" />}
      note="Measured every Monday · above 500 an estimate (about ±10)"
    >
      {!l ? (
        <EmptyState>Not measured yet.</EmptyState>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Kpi
              label="Connections"
              value={linkedinLabel(l)}
              sub={l.connections == null && !l.connections500 ? 'the list of connections is hidden' : l.reached500On ? `500+ since ${shortDate(l.reached500On)}` : `measured ${shortDate(l.checkedOn)}`}
            />
            <Kpi label="In 30 days" value={l.connections30d == null ? '–' : `${l.connections30d > 0 ? '+' : l.connections30d < 0 ? '−' : ''}${Math.abs(l.connections30d)}`} sub={l.connections30d == null ? 'after a month of measurements' : 'connections'} />
            <Kpi label="Followers" value={num(l.followers)} sub={l.followers30d == null ? undefined : `${l.followers30d >= 0 ? '+' : '−'}${Math.abs(l.followers30d)} in 30 days`} />
            <div className="flex flex-col justify-center gap-1">
              {counts.length > 1 && <Sparkline values={counts} label={`${name}: LinkedIn connections by week`} />}
              {l.profileUrl && /^https:\/\/([a-z]+\.)?linkedin\.com\//.test(l.profileUrl) && (
              <a href={l.profileUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm text-gray-600 hover:link">
                  Profile on LinkedIn
                </a>
              )}
            </div>
          </div>
          <div className="-mx-6 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-xs uppercase tracking-wider text-gray-500">
                  <th scope="col" className="px-3 py-2 pl-6 text-left font-semibold">Measured</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">Connections</th>
                  <th scope="col" className="px-3 py-2 pr-6 text-right font-semibold">Followers</th>
                </tr>
              </thead>
              <tbody>
                {history.map((p) => (
                  <tr key={p.checkedOn} className="border-b border-gray-50 last:border-0">
                    <td className="whitespace-nowrap px-3 py-2 pl-6">{shortDate(p.checkedOn)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{linkedinLabel(p)}</td>
                    <td className="whitespace-nowrap px-3 py-2 pr-6 text-right tabular-nums">{num(p.followers)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

const TABS = [
  { to: '/sales', label: 'Overview' },
  { to: '/sales/reports', label: 'Reports' },
  { to: '/sales/settings', label: 'Settings' },
];

function WithTabs({ children }: { children: ReactNode }) {
  const admin = useIsAdmin();
  const { trail, title, facts, onTab, context } = useModuleTrail({ to: '/sales', label: 'Sales performance' }, TABS.map((t) => t.to));
  return (
    <div className="space-y-6">
      <PageHeader title={title} icon={BarChart3} trail={trail} facts={!onTab}>
        {onTab ? 'The sales team at a glance. For the board and people with access.' : facts}
      </PageHeader>
      <ModuleTabs label="Sales performance" tabs={admin ? TABS : TABS.filter((t) => t.to !== '/sales/settings')} />
      <CrumbsContext.Provider value={context}>{children}</CrumbsContext.Provider>
    </div>
  );
}

export function SalesPage() {
  const admin = useIsAdmin();
  return (
    <Routes>
      <Route
        index
        element={
          <WithTabs>
            <Board />
          </WithTabs>
        }
      />
      <Route
        path="settings"
        element={
          admin ? (
            <WithTabs>
              <SettingsPage />
            </WithTabs>
          ) : (
            <Navigate to="/sales" replace />
          )
        }
      />
      <Route
        path="reports"
        element={
          <WithTabs>
            <ReportsList />
          </WithTabs>
        }
      />
      <Route
        path="reports/:reportId"
        element={
          <WithTabs>
            <ReportView />
          </WithTabs>
        }
      />
      <Route path=":id" element={<TraderReport />} />
    </Routes>
  );
}
