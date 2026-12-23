import { formatMoney } from '../../../shared/format.ts';
import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, Bell, CheckCircle2, ChevronDown, CircleAlert, KeyRound, OctagonAlert, TrendingUp, Zap } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { Link } from 'react-router-dom';
import {
  alertsNow,
  allTokens,
  API_AREAS,
  AREA_COLORS,
  AREA_NAMES,
  AREAS,
  budgetStates,
  compact,
  dayName,
  modelName,
  monthName,
  monthOf,
  monthView,
  percent,
  safePerDay,
  shiftMonth,
  usd,
  type AiCostsBoard,
  type AlertKind,
  type Area,
  type AreaView,
  type BudgetState,
  type CostItem,
  type MonthView,
} from '../../../shared/aiCosts.ts';
import { Pill } from '../../components/Pill';
import { AreaLegend, BudgetBar, BurnChart, ChartCard, FlowChart, StackChart, type StackPoint } from './charts';
import { usedAreas } from './chartData';
import { CountUp } from './CountUp';

const go = 'link tap inline-flex items-center gap-1 text-sm';

/** "Forecast +23% vs November": the whole month against the whole month before. */
function Versus({ now, before, view, named = false }: { now: number; before: number; view: MonthView; named?: boolean }) {
  if (before < 0.5) return null;
  const change = now / before - 1;
  const month = monthName(shiftMonth(view.month, -1)).split(' ')[0];
  const words = Math.abs(change) < 0.01 ? `as in ${month}` : `${change > 0 ? '+' : '−'}${percent(Math.abs(change))} vs ${month}`;
  return <Pill tone={change > 0.05 ? 'amber' : change < -0.05 ? 'green' : 'gray'}>{named && view.current ? `Forecast ${words}` : words}</Pill>;
}

function Verdict({ view, state }: { view: MonthView; state: BudgetState | undefined }) {
  if (!state) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-gray-700">
        No budget yet, so nothing can warn you. <Link to="/ai-costs/setup" className={go}>Set a budget <ArrowRight size={14} /></Link>
      </p>
    );
  }
  const over = state.forecast - state.limit;
  const [Icon, color, text] =
    state.level === 'over'
      ? ([OctagonAlert, 'text-red-700', `Over the budget by ${usd(state.spent - state.limit)}.`] as const)
      : view.current && over > 0
        ? ([AlertTriangle, 'text-amber-700', `Heading ${usd(over)} over the budget by the end of the month.`] as const)
        : state.level === 'warning' && view.current
          ? ([AlertTriangle, 'text-amber-700', `${percent(state.spent / state.limit)} used, but the month should still fit in the budget.`] as const)
          : ([CheckCircle2, 'text-green-700', view.current ? `On track: ${usd(-over)} under the budget at the end of the month.` : `${usd(state.limit - state.spent)} under the budget.`] as const);
  return (
    <p className="flex items-start gap-2 text-sm font-medium text-gray-900">
      <Icon size={18} className={`mt-px shrink-0 ${color}`} aria-hidden="true" />
      {text}
    </p>
  );
}

function Tile({ label, value, format = usd, children, index }: { label: string; value: number; format?: (v: number) => string; children?: ReactNode; index: number }) {
  return (
    <m.div className="min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 * index, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>
      <p className="text-sm text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-gray-900">
        <CountUp value={value} format={format} />
      </p>
      {children && <p className="mt-1 text-xs text-gray-500">{children}</p>}
    </m.div>
  );
}

const ALERT_ICONS: Record<AlertKind, typeof Bell> = { spent: OctagonAlert, forecast: TrendingUp, spike: Zap, stale: CircleAlert };

/** What an administrator should do something about, now. */
function Attention({ board }: { board: AiCostsBoard }) {
  const [history, setHistory] = useState(false);
  const alerts = alertsNow(board, board.today);
  const unassigned = board.sources.filter((s) => s.source === 'anthropic' && s.area === 'other' && !s.manual);
  const rows = [
    ...alerts.map((a) => ({ key: a.key, Icon: ALERT_ICONS[a.kind], tone: a.kind === 'spent' && a.facts.share === 100 ? 'bg-red-50 text-red-700' : a.kind === 'spent' && a.facts.share === 50 ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-800', title: a.title, body: a.body, to: null as string | null })),
    ...(unassigned.length ? [{ key: 'keys', Icon: KeyRound, tone: 'bg-gray-100 text-gray-600', title: `${unassigned.length === 1 ? 'One Claude API key is' : `${unassigned.length} Claude API keys are`} not assigned to an area`, body: unassigned.map((s) => s.name).join(', '), to: '/ai-costs/setup' }] : []),
    ...(!board.usage.length ? [{ key: 'console', Icon: KeyRound, tone: 'bg-gray-100 text-gray-600', title: 'The Claude Console is not connected yet', body: 'Until then the Claude API is counted from credits bought and the calls the Intranet and n8n report.', to: '/ai-costs/setup' }] : []),
  ];
  return (
    <ChartCard
      title="Needs attention"
      actions={
        board.alerts.length > 0 && (
          <button type="button" aria-expanded={history} onClick={() => setHistory(!history)} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
            Sent alerts <ChevronDown size={16} className={`transition-transform ${history ? 'rotate-180' : ''}`} />
          </button>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-gray-600">
          <CheckCircle2 size={18} className="text-green-700" aria-hidden="true" /> All quiet. Spending is within the limits.
        </p>
      ) : (
        <ul className="space-y-3">
          <AnimatePresence initial>
            {rows.map(({ key, Icon, tone, title, body, to }, i) => (
              <m.li key={key} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ delay: i * 0.07 }} className="flex items-start gap-3">
                <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${tone}`}>
                  <Icon size={18} aria-hidden="true" />
                </span>
                <span className="min-w-0 text-sm">
                  <b className="block font-medium text-gray-900 [overflow-wrap:anywhere]">{title}</b>
                  <span className="text-gray-600 [overflow-wrap:anywhere]">{body}</span>{' '}
                  {to && <Link to={to} className={go}>Set up <ArrowRight size={14} /></Link>}
                </span>
              </m.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
      {history && (
        <ul className="mt-4 space-y-2 border-t border-gray-100 pt-3 text-sm">
          {board.alerts.map((a) => (
            <li key={a.id} className="flex gap-3">
              <span className="w-14 shrink-0 text-gray-500">{dayName(a.at.slice(0, 10))}</span>
              <span className="min-w-0 text-gray-700 [overflow-wrap:anywhere]">{a.title}</span>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}

const itemNote = (item: CostItem) => [item.tokens > 0 ? `${compact(item.tokens)} tokens` : null, item.requests > 0 ? `${compact(item.requests)} call${item.requests === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ');

function AreaRow({ area, max, budget, view, open, onToggle }: { area: AreaView; max: number; budget: BudgetState | undefined; view: MonthView; open: boolean; onToggle: () => void }) {
  const top = Math.max(...area.items.map((i) => i.usd), 0.0001);
  return (
    <li className="border-b border-gray-100 last:border-0">
      <button type="button" aria-expanded={open} onClick={onToggle} className="block w-full rounded-lg py-3 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]">
        <span className="flex items-center gap-2 px-1">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: AREA_COLORS[area.area] }} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-900">{AREA_NAMES[area.area]}</span>
          {budget && budget.level !== 'ok' && <Pill tone={budget.level === 'over' ? 'red' : 'amber'}>{budget.level === 'over' ? 'Over budget' : 'Near budget'}</Pill>}
          {(!budget || budget.level === 'ok') && <span className="hidden sm:inline"><Versus now={area.forecast} before={area.before} view={view} /></span>}
          <span className="w-20 shrink-0 text-right text-sm font-semibold tabular-nums text-gray-900">{usd(area.spent)}</span>
          <ChevronDown size={16} className={`shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </span>
        <span className="mt-2 block px-1">
          {budget ? (
            <BudgetBar size="small" spent={area.spent} forecast={area.forecast} limit={budget.limit} level={budget.level} label={`${AREA_NAMES[area.area]} budget`} />
          ) : (
            <span className="block h-2 rounded-full bg-gray-100">
              <m.span className="block h-2 rounded-full" style={{ background: AREA_COLORS[area.area] }} initial={{ width: 0 }} animate={{ width: `${Math.max((area.spent / max) * 100, area.spent > 0 ? 0.8 : 0)}%` }} transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }} />
            </span>
          )}
          {budget && <span className="mt-1 block text-xs text-gray-500">{percent(area.spent / budget.limit)} of {usd(budget.limit)}{view.current ? `, forecast ${usd(area.forecast)}` : ''}</span>}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <m.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }} className="overflow-hidden">
            <ul className="space-y-2 pb-4 pl-6 pr-7">
              {area.items.map((item) => (
                <li key={item.id} className="text-sm">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 [overflow-wrap:anywhere] text-gray-800">{item.name}</span>
                    <span className="shrink-0 tabular-nums text-gray-900">{usd(item.usd)}</span>
                  </span>
                  <span className="mt-1 flex items-center gap-3">
                    <span className="h-1 flex-1 rounded-full bg-gray-100">
                      <span className="block h-1 rounded-full" style={{ width: `${(item.usd / top) * 100}%`, background: AREA_COLORS[area.area] }} />
                    </span>
                    <span className="shrink-0 text-xs text-gray-500">{itemNote(item) || (item.before > 0.005 ? `${usd(item.before)} the month before` : '')}</span>
                  </span>
                </li>
              ))}
              {area.items.length === 0 && <li className="text-sm text-gray-500">Nothing this month.</li>}
            </ul>
          </m.div>
        )}
      </AnimatePresence>
    </li>
  );
}

function Models({ view }: { view: MonthView }) {
  const t = view.tokens;
  const prompt = t.input + t.cacheRead + t.cacheWrite;
  const cached = prompt ? t.cacheRead / prompt : 0;
  const ring = 2 * Math.PI * 34;
  return (
    <ChartCard title="Tokens and models" note={view.official ? 'From the Claude Console.' : 'Only the calls the Intranet and n8n report.'}>
      {allTokens(t) === 0 ? (
        <p className="text-sm text-gray-500">No token data for this month yet.</p>
      ) : (
        <>
          <div className="flex items-center gap-5">
            <svg width="84" height="84" viewBox="0 0 84 84" role="img" aria-label={`${percent(cached)} of the input came from the cache`} className="shrink-0">
              <circle cx="42" cy="42" r="34" fill="none" stroke="#cce3fd" strokeWidth="9" />
              <m.circle cx="42" cy="42" r="34" fill="none" stroke="#257de0" strokeWidth="9" strokeLinecap="round" strokeDasharray={ring} transform="rotate(-90 42 42)" initial={{ strokeDashoffset: ring }} animate={{ strokeDashoffset: ring * (1 - cached) }} transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }} />
              <text x="42" y="47" textAnchor="middle" style={{ fontSize: 15, fontWeight: 600, fill: '#1A1A1A' }}>{percent(cached)}</text>
            </svg>
            <div className="min-w-0 text-sm text-gray-600">
              <p className="text-2xl font-semibold text-gray-900"><CountUp value={allTokens(t)} format={compact} /> <span className="text-sm font-normal text-gray-500">tokens</span></p>
              <p>{percent(cached)} of the input came from the cache, which costs a fraction of the normal price.</p>
            </div>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1.5 pr-3 font-medium">Model</th>
                  <th className="hidden px-3 py-1.5 text-right font-medium sm:table-cell">Input</th>
                  <th className="hidden px-3 py-1.5 text-right font-medium sm:table-cell">From cache</th>
                  <th className="px-3 py-1.5 text-right font-medium">Output</th>
                  <th className="px-3 py-1.5 text-right font-medium">Calls</th>
                  <th className="py-1.5 pl-3 text-right font-medium">Cost, USD</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {view.models.map((row) => (
                  <tr key={row.model} className="border-t border-gray-100">
                    <td className="whitespace-nowrap py-2 pr-3 text-gray-900">{modelName(row.model)}</td>
                    <td className="hidden px-3 py-2 text-right text-gray-600 sm:table-cell">{compact(row.input + row.cacheWrite)}</td>
                    <td className="hidden px-3 py-2 text-right text-gray-600 sm:table-cell">{compact(row.cacheRead)}</td>
                    <td className="px-3 py-2 text-right text-gray-600">{compact(row.output)}</td>
                    <td className="px-3 py-2 text-right text-gray-600">{compact(row.requests)}</td>
                    <td className="whitespace-nowrap py-2 pl-3 text-right font-medium text-gray-900">{usd(row.usd).replace(' USD', '')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </ChartCard>
  );
}

function Fixed({ view }: { view: MonthView }) {
  return (
    <ChartCard title="Subscriptions and services" note="From Tool invoices, in dollars at the rate of the day.">
      {view.fixedCosts.length === 0 ? (
        <p className="text-sm text-gray-500">No invoices for this month yet.</p>
      ) : (
        <ul className="divide-y divide-gray-100 text-sm">
          {view.fixedCosts.map((f, i) => (
            <li key={`${f.toolId}-${i}`} className="flex items-center gap-3 py-2.5">
              <span className="w-12 shrink-0 text-gray-500">{dayName(f.day)}</span>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: AREA_COLORS[f.area] }} title={AREA_NAMES[f.area]} />
              <span className="min-w-0 flex-1 truncate text-gray-900">{f.name}</span>
              {f.expected && <Pill tone="muted" title="The invoice has not come yet; last month's amount">Expected</Pill>}
              {f.currency !== 'USD' && <span className="hidden text-gray-500 sm:inline">{formatMoney(f.amount, f.currency)}</span>}
              <span className={`w-20 shrink-0 whitespace-nowrap text-right tabular-nums ${f.expected ? 'text-gray-500' : 'font-medium text-gray-900'}`}>{usd(f.usd)}</span>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}

function CostTable({ points, areas }: { points: StackPoint[]; areas: readonly Area[] }) {
  return (
    <div className="max-h-72 overflow-auto">
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-right text-xs text-gray-500">
            <th className="py-1.5 pr-3 text-left font-medium">When</th>
            {areas.map((a) => <th key={a} className="px-3 py-1.5 font-medium">{AREA_NAMES[a]}</th>)}
            <th className="py-1.5 pl-3 font-medium">Together</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.id} className="border-t border-gray-100 text-right">
              <th scope="row" className="whitespace-nowrap py-1.5 pr-3 text-left font-normal text-gray-900">{p.title}</th>
              {areas.map((a) => <td key={a} className="whitespace-nowrap px-3 py-1.5 text-gray-600">{usd(p.costs[a])}</td>)}
              <td className="whitespace-nowrap py-1.5 pl-3 font-medium text-gray-900">{usd(areas.reduce((t, a) => t + p.costs[a], 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A stacked chart with its legend and the same numbers as a table. */
function Stacked({ title, note, points, ariaLabel, ...rest }: { title: string; note?: string; points: StackPoint[]; ariaLabel: string; picked?: string; focus?: Area | null; onFocus?: (a: Area | null) => void; onPick?: (id: string) => void }) {
  const [table, setTable] = useState(false);
  const areas = usedAreas(points);
  const { onFocus, ...chart } = rest;
  return (
    <ChartCard
      title={title}
      note={note}
      actions={
        areas.length > 0 && (
          <button type="button" aria-pressed={table} onClick={() => setTable(!table)} className="text-sm text-gray-500 hover:text-gray-800">
            {table ? 'Show chart' : 'Show table'}
          </button>
        )
      }
    >
      {areas.length === 0 ? (
        <p className="text-sm text-gray-500">No daily data for this month yet.</p>
      ) : table ? (
        <CostTable points={points} areas={areas} />
      ) : (
        <div className="space-y-3">
          <StackChart points={points} areas={areas} ariaLabel={ariaLabel} {...chart} />
          <AreaLegend areas={areas} onFocus={onFocus} />
        </div>
      )}
    </ChartCard>
  );
}

export function Overview({ board, month, setMonth }: { board: AiCostsBoard; month: string; setMonth: (month: string) => void }) {
  const [focus, setFocus] = useState<Area | null>(null);
  const [open, setOpen] = useState<Area | null>(null);
  const view = useMemo(() => monthView(board, month, board.today), [board, month]);
  const months = useMemo(() => Array.from({ length: 6 }, (_, i) => monthView(board, shiftMonth(monthOf(board.today), i - 5), board.today)), [board]);
  const states = budgetStates(view, board.budgets);
  const total = states.find((s) => s.area === 'total');
  const safe = total ? safePerDay(view, total.limit) : null;
  const areas = view.areas.filter((a) => a.spent > 0 || a.before > 0 || board.budgets[a.area]).sort((a, b) => b.spent - a.spent);
  const max = Math.max(...areas.map((a) => a.spent), 0.01);

  const daily: StackPoint[] = view.days.filter((d) => d.spent !== null).map((d) => ({ id: d.day, label: String(Number(d.day.slice(8))), title: dayName(d.day), costs: d.api }));
  const monthly: StackPoint[] = months.map((v) => ({
    id: v.month,
    label: monthName(v.month).slice(0, 3),
    title: monthName(v.month),
    costs: Object.fromEntries(AREAS.map((a) => [a, v.areas.find((x) => x.area === a)!.spent])) as StackPoint['costs'],
    ahead: v.current ? Math.max(0, v.forecast - v.spent) : 0,
  }));

  return (
    <div className="space-y-6">
      <section aria-label="Budget" className="grid min-w-0 gap-6 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="flex min-w-0 flex-col justify-center gap-4">
          <div>
            <p className="text-sm text-gray-500">{view.current ? `Spent so far in ${monthName(month)}` : `Spent in ${monthName(month)}`}</p>
            <p className="mt-1 text-5xl font-semibold tracking-tight text-gray-900 sm:text-6xl">
              <CountUp value={view.spent} format={usd} />
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {total && <span className="text-sm text-gray-600">{percent(view.spent / total.limit)} of the {usd(total.limit)} budget</span>}
              <Versus named now={view.forecast} before={view.before} view={view} />
            </div>
          </div>
          <div className="space-y-2">
            <BudgetBar key={month} spent={view.spent} forecast={view.forecast} limit={total?.limit ?? null} level={total?.level ?? 'none'} label="Budget for everything" />
            {view.current && <p className="text-xs text-gray-500">Striped: the forecast for the rest of the month.</p>}
          </div>
          <Verdict view={view} state={total} />
        </div>
        <div className="min-w-0">
          <BurnChart view={view} limit={total?.limit ?? null} />
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {view.current ? (
          <Tile index={0} label="Forecast for the month" value={view.forecast}>
            {usd(view.forecast - view.spent)} still to come
          </Tile>
        ) : (
          <Tile index={0} label="Average per day" value={view.spent / view.days.length} />
        )}
        {view.current && safe !== null ? (
          <Tile index={1} label="Safe Claude API pace per day" value={safe} format={usd}>
            Now {usd(view.apiPerDay)} per day{view.apiPerDay > safe ? ', too fast for the budget' : ''}
          </Tile>
        ) : (
          <Tile index={1} label="Claude API per day" value={view.current ? view.apiPerDay : view.api / view.days.length} />
        )}
        <Tile index={2} label="Claude API" value={view.api}>
          {view.official ? `${compact(view.tokens.requests)} calls` : 'Credits bought and known calls'}
        </Tile>
        <Tile index={3} label="Subscriptions and services" value={view.fixed}>
          {view.fixedCosts.some((f) => f.expected) ? `${usd(view.fixedCosts.filter((f) => f.expected).reduce((t, f) => t + f.usd, 0))} more expected` : 'All invoices are here'}
        </Tile>
      </div>

      {view.current && <Attention board={board} />}

      <ChartCard title="Where the money goes" note="In USD, from the month's total to each area and tool. Point at a stream to follow it.">
        {view.spent > 0 ? <FlowChart view={view} focus={focus} onFocus={setFocus} /> : <p className="text-sm text-gray-500">Nothing spent this month.</p>}
      </ChartCard>

      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-6">
          <ChartCard title="Every area in detail" note={view.current ? 'Month-end forecast against last month. Open an area to see its workflows, keys or tools.' : 'Open an area to see its workflows, keys or tools.'}>
            <ul>
              {areas.map((a) => (
                <AreaRow key={a.area} area={a} max={max} view={view} budget={states.find((s) => s.area === a.area)} open={open === a.area} onToggle={() => setOpen(open === a.area ? null : a.area)} />
              ))}
            </ul>
          </ChartCard>
          <Models view={view} />
        </div>
        <div className="min-w-0 space-y-6">
          <Stacked title="Claude API day by day" note={view.official ? 'In USD, days in UTC as in the Claude Console.' : 'In USD: known calls, and credits on the day they were bought.'} points={daily} ariaLabel={`Claude API costs per day in ${monthName(month)}, ${usd(view.api)} together`} focus={focus && API_AREAS.includes(focus) ? focus : null} onFocus={setFocus} />
          <Stacked title="Six months" note="In USD. Choose a month to open it." points={monthly} ariaLabel="All AI spending per month" picked={month} onPick={setMonth} />
          <Fixed view={view} />
        </div>
      </div>

      <p className="text-xs text-gray-500">
        Not measured per task: work in Claude and Claude Code on the subscription (project threads included) has a flat price, so only its invoice is here. Costs of single workflows and functions are estimates from the tokens they used and the price list; the Claude Console has the final amounts, up to a few hours late.
      </p>
    </div>
  );
}
