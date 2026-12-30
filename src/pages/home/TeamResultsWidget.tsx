import { ArrowRight, ChevronRight, Gauge, Hourglass } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDay, formatNumber } from '../../../shared/format';
import { missingCostsText } from '../../../shared/myResults';
import { ALERT_TITLES, FORECAST_FROM_DAY, alertLine, eur, pct, quarterLabel, targetPct, type AlertCode } from '../../../shared/salesApi';
import { INQUIRY_DAYS, type PaceState, type TeamResults, type TeamTrader } from '../../../shared/teamResults';
import { MissingCostsNote } from '../../components/MissingCostsNote';
import { Pill, type PillTone } from '../../components/Pill';
import { GoalBar, GoalLegend } from '../sales/charts';
import { syncedNote } from '../sales/format';
import { useWidget } from './useWidget';
import { Widget, WidgetState } from './Widget';

const MAX_ALERTS = 5;
/** Sales performance opens on the same quarter. */
const QUARTER = '?period=quarter';

const PACE: Record<PaceState, { label: string; tone: PillTone } | null> = {
  on_target: { label: 'On pace', tone: 'green' },
  below_target: { label: 'Below target pace', tone: 'amber' },
  below_break_even: { label: 'Below break-even pace', tone: 'red' },
  early: null,
  no_position: { label: 'Position not set', tone: 'muted' },
  no_margin: { label: 'Margin not connected', tone: 'muted' },
};

/** The quarter of the whole team. */
function Quarter({ data }: { data: TeamResults }) {
  const { quarter: q } = data;
  const goals = data.targetEur != null;
  const measured = data.traders.filter((t) => t.pace === 'on_target' || t.pace === 'below_target' || t.pace === 'below_break_even');
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm text-gray-600">
          Margin of Trade in {quarterLabel(q.from)} <span className="text-gray-500">· day {q.day} of {q.days}</span>
        </p>
        {goals && (
          <p className="text-sm tabular-nums text-gray-900">
            <span className="font-semibold">{pct(targetPct(data.eurWithGoals, data.targetEur))}</span> of target
            <span className="text-gray-500"> · {pct(targetPct(data.eurWithGoals, data.breakEvenEur))} of break-even</span>
          </p>
        )}
      </div>
      <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{eur(data.eur)}</p>
      <div className="mt-2">
        <GoalBar value={data.eurWithGoals} breakEven={data.breakEvenEur} target={data.targetEur} label={`Trade: margin ${eur(data.eurWithGoals)}, break-even ${eur(data.breakEvenEur)}, target ${eur(data.targetEur)}`} />
      </div>
      <p className="mt-1 text-xs text-gray-500">
        {goals ? `${eur(data.breakEvenEur)} break-even · ${eur(data.targetEur)} target` : 'No positions are set, so there is no break-even or target.'}
        {goals && data.forecastEur != null && ` · at this pace ${eur(data.forecastEur)} by ${formatDay(q.to)}`}
        {goals && q.day < FORECAST_FROM_DAY && ` · forecast from day ${FORECAST_FROM_DAY}`}
      </p>
      {measured.length > 0 && (
        <p className="mt-2 text-sm text-gray-900">
          <span className="font-semibold">{measured.filter((t) => t.pace === 'on_target').length} of {measured.length}</span> traders are on pace for their target.
        </p>
      )}
      <MissingCostsNote text={missingCostsText(data.missingCosts?.invoices ?? 0, 'the team’s')} />
      {!data.missingCosts && <p className="mt-2 text-xs text-gray-500">Invoices without costs could not be checked right now.</p>}
    </>
  );
}

function TraderLine({ t }: { t: TeamTrader }) {
  const pace = PACE[t.pace];
  return (
    <li>
      <Link
        to={`/sales/${t.employeeId}${QUARTER}`}
        className="block rounded-lg px-2 py-2 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
      >
        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="min-w-0 truncate text-sm font-medium text-gray-900">{t.fullName}</span>
          <span className="flex items-center gap-2 text-sm tabular-nums">
            {pace && <Pill tone={pace.tone}>{pace.label}</Pill>}
            {t.eur != null && t.targetEur != null && (
              <span className="min-w-10 text-right font-semibold text-gray-900">
                {pct(targetPct(t.eur, t.targetEur))}
                <span className="sr-only"> of target</span>
              </span>
            )}
          </span>
        </span>
        {t.eur != null && t.targetEur != null && (
          <span className="mt-1 block">
            <GoalBar value={t.eur} breakEven={t.breakEvenEur} target={t.targetEur} label={`${t.fullName}: margin ${eur(t.eur)}, break-even ${eur(t.breakEvenEur)}, target ${eur(t.targetEur)}`} />
          </span>
        )}
        <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-gray-500">
          {t.eur != null && <span className="tabular-nums">{eur(t.eur)}{t.targetEur != null && ` of ${eur(t.targetEur)}`}</span>}
          {t.missingCosts > 0 && (
            <span className="inline-flex items-center gap-1 text-amber-800">
              <Hourglass size={12} aria-hidden="true" /> {t.missingCosts} {t.missingCosts === 1 ? 'invoice' : 'invoices'} without costs
            </span>
          )}
          {t.waitingOnUs != null && t.waitingOnUs > 0 && <span>{formatNumber(t.waitingOnUs)} {t.waitingOnUs === 1 ? 'inquiry waits' : 'inquiries wait'} for a reply</span>}
        </span>
      </Link>
    </li>
  );
}

function Count({ value, label }: { value: number; label: string }) {
  return (
    <Link to={`/sales${QUARTER}`} className="group block min-w-0 rounded-lg bg-[#F5F5F5] px-4 py-3 transition-colors hover:bg-gray-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]">
      <span className="flex items-center justify-between text-2xl font-bold tabular-nums text-gray-900">
        {formatNumber(value)}
        <ChevronRight size={14} className="text-gray-400 group-hover:text-[#CC1F1F]" aria-hidden="true" />
      </span>
      <span className="mt-0.5 block text-xs text-gray-600">{label}</span>
    </Link>
  );
}

function Attention({ data }: { data: TeamResults }) {
  const more = data.alerts.length - MAX_ALERTS;
  return (
    <>
      <h3 className="mb-2 text-sm font-semibold text-gray-900">Needs a reaction</h3>
      {data.inquiries ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Count value={data.inquiries.waitingOnUs} label="inquiries wait for our reply" />
            <Count value={data.inquiries.unassigned} label="with no reply and no owner" />
          </div>
          <p className="mt-1 text-xs text-gray-500">Customer inquiries of the last {INQUIRY_DAYS} days.</p>
        </>
      ) : (
        <p className="text-sm text-gray-600">The customer inquiries cannot be read right now.</p>
      )}
      {data.alerts.length ? (
        <ul className="mt-3 divide-y divide-gray-100">
          {data.alerts.slice(0, MAX_ALERTS).map((a, i) => (
            <li key={`${a.code}-${a.employee_id}-${a.subject}-${i}`} className="py-2">
              <p className="text-sm text-gray-900">
                <span className="font-medium">{ALERT_TITLES[a.code as AlertCode] ?? a.label}</span>
                {a.full_name && ` · ${a.full_name}`}
              </p>
              <p className="text-xs text-gray-600">{alertLine(a)}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-gray-500">No alerts.</p>
      )}
      {more > 0 && (
        <Link to={`/sales${QUARTER}`} className="inline-flex min-h-11 items-center text-sm link">
          {more} more in Sales performance
        </Link>
      )}
    </>
  );
}

/**
 * "Team results" (Paweł 30.12.2026) for the board and the C-level: Trade in the quarter, each trader against the
 * target, and what needs a reaction. For the people with Sales performance; every part leads there.
 */
export function TeamResultsWidget({ className }: { className?: string }) {
  const { data, error, loading } = useWidget<TeamResults>('team');
  return (
    <Widget
      id="team"
      title="Team results"
      icon={Gauge}
      className={className}
      action={
        <Link to={`/sales${QUARTER}`} className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 hover:text-[#CC1F1F] sm:h-8 pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]">
          Sales performance <ArrowRight size={16} />
        </Link>
      }
    >
      {loading ? (
        <WidgetState kind="loading" />
      ) : error || !data ? (
        <WidgetState kind="error">{error ?? 'No data.'}</WidgetState>
      ) : (
        <div className="@container">
          <div className="grid gap-6 @3xl:grid-cols-2 @3xl:grid-rows-[auto_1fr]">
            <div className="min-w-0"><Quarter data={data} /></div>
            {/* Beside the other two parts when there is room; between them in one column. */}
            <div className="min-w-0 @3xl:row-span-2">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2">
                <h3 className="text-sm font-semibold text-gray-900">Traders, % of target</h3>
                <GoalLegend />
              </div>
              <ul className="divide-y divide-gray-100">
                {data.traders.map((t) => <TraderLine key={t.employeeId} t={t} />)}
              </ul>
              <p className="mt-2 px-2 text-xs text-gray-500">{syncedNote(data.syncedAt)}.</p>
            </div>
            <div className="min-w-0"><Attention data={data} /></div>
          </div>
        </div>
      )}
    </Widget>
  );
}
