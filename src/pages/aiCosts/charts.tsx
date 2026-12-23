import { formatNumber } from '../../../shared/format.ts';
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { useWidth } from '../../lib/useWidth';
import { AREA_COLORS, AREA_NAMES, dayName, monthName, usd, type Area, type AreaCosts, type MonthView } from '../../../shared/aiCosts.ts';
import { Tooltip } from '../sales/charts';
import { AXIS_TEXT, GRID, niceMax } from '../sales/chartScale';
import { layoutFlow } from './chartData';

// The charts of AI costs, plain SVG with motion for the entrances. Rules (dataviz guide): one axis, a colour belongs to an
// area for good, thin marks with a 2 px gap, a tooltip on every mark, text in text colours, a table of the same numbers.

const EASE = [0.16, 1, 0.3, 1] as const;
const SPENT = '#257de0';
const LABEL = { fontSize: 11, fill: AXIS_TEXT } as const;

/** Axis amounts in dollars, without cents; the unit is in the title or the note of the chart. */
const axis = (value: number) => formatNumber(value, value < 10 ? 2 : 0);

/** Left and right arrows walk through the marks. */
const walk = (count: number, hover: number | null, setHover: (i: number | null) => void) => (e: KeyboardEvent) => {
  if (e.key === 'Escape') setHover(null);
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  e.preventDefault();
  const step = e.key === 'ArrowRight' ? 1 : -1;
  setHover(Math.min(Math.max((hover ?? (step > 0 ? -1 : count)) + step, 0), count - 1));
};

function Grid({ width, left, right, y, ticks }: { width: number; left: number; right: number; y: (v: number) => number; ticks: number[] }) {
  return (
    <g aria-hidden="true">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke={GRID} />
          <text x={left - 8} y={y(t) + 4} textAnchor="end" style={LABEL}>
            {axis(t)}
          </text>
        </g>
      ))}
    </g>
  );
}

const Row = ({ color, name, value }: { color?: string; name: string; value: string }) => (
  <span className="flex items-center justify-between gap-4 whitespace-nowrap">
    <span className="inline-flex items-center gap-1.5 text-gray-600">
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
      {name}
    </span>
    <b className="font-semibold tabular-nums">{value}</b>
  </span>
);

/** Spending from the first day of the month, the forecast to its end and the budget. */
export function BurnChart({ view, limit }: { view: MonthView; limit: number | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const { ref, width: W } = useWidth(640);
  const still = useReducedMotion();
  const id = useId();
  const H = W < 480 ? 200 : 240;
  const pad = { top: 18, right: 12, bottom: 24, left: 44 };
  const max = niceMax(Math.max(limit ?? 0, view.forecast, view.spent) * 1.02);
  const x = (i: number) => pad.left + (i / Math.max(view.days.length - 1, 1)) * (W - pad.left - pad.right);
  const y = (v: number) => pad.top + (1 - v / max) * (H - pad.top - pad.bottom);
  const line = (key: 'spent' | 'forecast') => view.days.flatMap((d, i) => (d[key] === null ? [] : [`${x(i)},${y(d[key])}`])).join(' L');
  const spent = line('spent');
  const lastIndex = view.days.reduce((last, d, i) => (d.spent === null ? last : i), 0);
  const now = view.days[lastIndex];
  // The forecast starts where the spending ends.
  const ahead = view.current ? [`${x(lastIndex)},${y(now.spent ?? 0)}`, line('forecast')].join(' L') : '';
  const h = hover === null ? null : view.days[hover];
  const hv = h ? (h.spent ?? h.forecast ?? 0) : 0;
  const reveal = (delay: number) => ({ initial: still ? false : { scaleX: 0 }, animate: { scaleX: 1 }, transition: { duration: 1.2, delay, ease: EASE }, style: { transformOrigin: 'left' } }) as const;

  return (
    <div ref={ref} className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        role="img"
        aria-label={`Spending day by day in ${monthName(view.month)}: ${usd(view.spent)} so far${view.current ? `, forecast ${usd(view.forecast)}` : ''}${limit ? `, budget ${usd(limit)}` : ''}`}
        tabIndex={0}
        className="block touch-pan-y rounded-md focus-visible:outline-2 focus-visible:outline-[#CC1F1F]"
        onKeyDown={walk(view.days.length, hover, setHover)}
        onBlur={() => setHover(null)}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const at = ((e.clientX - box.left - pad.left) / (W - pad.left - pad.right)) * (view.days.length - 1);
          setHover(Math.min(Math.max(Math.round(at), 0), view.days.length - 1));
        }}
      >
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={SPENT} stopOpacity="0.22" />
            <stop offset="1" stopColor={SPENT} stopOpacity="0.02" />
          </linearGradient>
          <clipPath id={`${id}-spent`}>
            <m.rect key={view.month} x={0} y={0} width={x(lastIndex) + 1} height={H} {...reveal(0.1)} />
          </clipPath>
          <clipPath id={`${id}-ahead`}>
            <m.rect key={view.month} x={x(lastIndex)} y={0} width={W - x(lastIndex)} height={H} {...reveal(0.9)} style={{ transformOrigin: `${x(lastIndex)}px 0px` }} />
          </clipPath>
        </defs>
        <Grid width={W} left={pad.left} right={pad.right} y={y} ticks={[0, 0.25, 0.5, 0.75, 1].map((f) => f * max)} />
        {view.days.map((d, i) =>
          i === 0 || (i + 1) % (W < 480 ? 10 : 5) === 0 ? (
            <text key={d.day} x={x(i)} y={H - 6} textAnchor="middle" style={LABEL} aria-hidden="true">
              {i + 1}
            </text>
          ) : null,
        )}
        {spent && <path d={`M${x(0)},${y(0)} L${spent} L${x(lastIndex)},${y(0)} Z`} fill={`url(#${id}-fill)`} clipPath={`url(#${id}-spent)`} />}
        {limit !== null && (
          <g>
            <line x1={pad.left} x2={W - pad.right} y1={y(limit)} y2={y(limit)} stroke="#4b5563" strokeWidth="1.5" strokeDasharray="6 4" />
            <text x={pad.left + 6} y={y(limit) - 6} style={{ fontSize: 11, fontWeight: 600, fill: '#374151' }}>
              Budget {usd(limit)}
            </text>
          </g>
        )}
        {ahead && <path d={`M${ahead}`} fill="none" stroke={SPENT} strokeWidth="2" strokeDasharray="2 5" strokeLinecap="round" clipPath={`url(#${id}-ahead)`} />}
        {spent && <path d={`M${spent}`} fill="none" stroke={SPENT} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" clipPath={`url(#${id}-spent)`} />}
        {view.current && now.spent !== null && (
          <g>
            {!still && (
              <m.circle cx={x(lastIndex)} cy={y(now.spent)} fill={SPENT} initial={{ r: 5, opacity: 0 }} animate={{ r: [5, 16], opacity: [0.35, 0] }} transition={{ duration: 2, repeat: Infinity, delay: 1.2 }} />
            )}
            <m.circle cx={x(lastIndex)} cy={y(now.spent)} r="5" fill={SPENT} stroke="#fff" strokeWidth="2" initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1 }} />
          </g>
        )}
        {h && (
          <g pointerEvents="none">
            <line x1={x(hover!)} x2={x(hover!)} y1={pad.top} y2={H - pad.bottom} stroke="#9ca3af" />
            <circle cx={x(hover!)} cy={y(hv)} r="4.5" fill={SPENT} stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>
      {h && (
        <Tooltip x={(x(hover!) / W) * 100} y={(Math.max(y(hv) - 12, 40) / H) * 100} width={240}>
          <b className="block whitespace-nowrap">{dayName(h.day)}</b>
          {h.spent !== null ? <Row name="Spent so far" value={usd(h.spent)} /> : <Row name="Forecast" value={usd(h.forecast ?? 0)} />}
          {h.apiTotal > 0 && <Row name="Claude API this day" value={usd(h.apiTotal)} />}
          {limit !== null && <Row name="Of the budget" value={`${Math.round((hv / limit) * 100)}%`} />}
        </Tooltip>
      )}
    </div>
  );
}

export interface StackPoint {
  id: string;
  label: string;
  title: string;
  costs: AreaCosts;
  /** An extra pale part on top (the forecast of a running month). */
  ahead?: number;
}

/** Stacked bars over time, one colour per area. A click picks a bar when `onPick` is given. */
export function StackChart({ points, areas, ariaLabel, height = 220, picked, focus, onPick }: { points: StackPoint[]; areas: readonly Area[]; ariaLabel: string; height?: number; picked?: string; focus?: Area | null; onPick?: (id: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const { ref, width: W } = useWidth(640);
  const still = useReducedMotion();
  const pad = { top: 12, right: 8, bottom: 24, left: 44 };
  const total = (p: StackPoint) => areas.reduce((t, a) => t + p.costs[a], 0);
  const max = niceMax(Math.max(...points.map((p) => total(p) + (p.ahead ?? 0)), 0));
  const innerH = height - pad.top - pad.bottom;
  const y = (v: number) => pad.top + (1 - v / max) * innerH;
  const slot = (W - pad.left - pad.right) / Math.max(points.length, 1);
  const bar = Math.min(24, slot * 0.68);
  const every = slot < 14 ? 5 : slot < 22 ? 2 : 1;
  const h = hover === null ? null : points[hover];

  return (
    <div ref={ref} className="relative">
      <svg
        viewBox={`0 0 ${W} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={ariaLabel}
        tabIndex={0}
        className="block rounded-md focus-visible:outline-2 focus-visible:outline-[#CC1F1F]"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hover !== null) onPick?.(points[hover].id);
          walk(points.length, hover, setHover)(e);
        }}
        onBlur={() => setHover(null)}
        onPointerLeave={() => setHover(null)}
      >
        <Grid width={W} left={pad.left} right={pad.right} y={y} ticks={[0, 0.5, 1].map((f) => f * max)} />
        {points.map((p, i) => {
          const cx = pad.left + slot * i + slot / 2;
          const shown = areas.filter((a) => p.costs[a] > 0);
          let base = 0;
          return (
            <g key={p.id} opacity={hover === null || hover === i ? 1 : 0.45} style={{ transition: 'opacity 150ms' }}>
              {picked === p.id && <rect x={cx - slot / 2 + 1} y={pad.top - 6} width={slot - 2} height={innerH + 6} rx="6" fill="#f3f4f6" />}
              <m.g initial={still ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.7, delay: Math.min(i * 0.02, 0.5), ease: EASE }} style={{ transformOrigin: `${cx}px ${y(0)}px`, transformBox: 'view-box' }}>
                {shown.map((a, k) => {
                  const top = y(base + p.costs[a]);
                  const size = y(base) - top;
                  base += p.costs[a];
                  const last = k === shown.length - 1;
                  // A 2 px gap between the parts, except where a part is thinner than that.
                  const gap = k > 0 && size > 3 ? 2 : 0;
                  const r = last ? Math.min(4, size) : 0;
                  const x0 = cx - bar / 2;
                  const height_ = Math.max(size - gap, 0.5);
                  return <path key={a} d={`M${x0},${top + height_} v${-(height_ - r)} q0,${-r} ${r},${-r} h${bar - 2 * r} q${r},0 ${r},${r} v${height_ - r} Z`} fill={AREA_COLORS[a]} opacity={focus && focus !== a ? 0.18 : 1} style={{ transition: 'opacity 150ms' }} />;
                })}
                {Boolean(p.ahead) && <rect x={cx - bar / 2 + 0.75} y={y(base + p.ahead!)} width={bar - 1.5} height={Math.max(y(base) - y(base + p.ahead!) - 2, 0)} rx="4" fill="#f9fafb" stroke="#9ca3af" strokeWidth="1.5" strokeDasharray="3 3" />}
              </m.g>
              {i % every === 0 && (
                <text x={cx} y={height - 6} textAnchor="middle" style={LABEL} aria-hidden="true">
                  {p.label}
                </text>
              )}
              <rect x={cx - slot / 2} y={0} width={slot} height={height} fill="transparent" onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)} onClick={() => onPick?.(p.id)} style={onPick ? { cursor: 'pointer' } : undefined} />
            </g>
          );
        })}
      </svg>
      {h && (
        <Tooltip x={((pad.left + slot * hover! + slot / 2) / W) * 100} y={(Math.max(y(total(h) + (h.ahead ?? 0)) - 8, 60) / height) * 100} width={260}>
          <b className="block whitespace-nowrap">{h.title}</b>
          {[...areas].reverse().filter((a) => h.costs[a] > 0).map((a) => (
            <Row key={a} color={AREA_COLORS[a]} name={AREA_NAMES[a]} value={usd(h.costs[a])} />
          ))}
          <Row name="Together" value={usd(total(h))} />
          {Boolean(h.ahead) && <Row name="Forecast for the month" value={usd(total(h) + h.ahead!)} />}
        </Tooltip>
      )}
    </div>
  );
}

/** Which area is which colour; pointing at a name lights it up in the chart. */
export function AreaLegend({ areas, onFocus }: { areas: readonly Area[]; onFocus?: (area: Area | null) => void }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
      {areas.map((a) => (
        <li key={a} className="inline-flex cursor-default items-center gap-1.5" onPointerEnter={() => onFocus?.(a)} onPointerLeave={() => onFocus?.(null)}>
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: AREA_COLORS[a] }} aria-hidden="true" />
          {AREA_NAMES[a]}
        </li>
      ))}
    </ul>
  );
}

/** Money running from the month's total to where it is spent. The width of a stream is its share. */
export function FlowChart({ view, focus, onFocus }: { view: MonthView; focus: Area | null; onFocus: (area: Area | null) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const { ref, width: W } = useWidth(640);
  const still = useReducedMotion();
  const small = W < 560;
  const label = small ? 132 : 200;
  const nodeW = 10;
  const colMid = small ? 0 : Math.round((W - label) * 0.42);
  const colEnd = W - label - nodeW;
  const { groups: laid, total, height: H, startTop, startHeight: wholeH } = layoutFlow(view, small ? 170 : 190);
  if (!total) return null;
  const ribbon = (x0: number, y0: number, x1: number, y1: number, h: number) => {
    const c = (x0 + x1) / 2;
    return `M${x0},${y0} C${c},${y0} ${c},${y1} ${x1},${y1} v${h} C${c},${y1 + h} ${c},${y0 + h} ${x0},${y0 + h} Z`;
  };
  const middle = (x0: number, y0: number, x1: number, y1: number, h: number) => {
    const c = (x0 + x1) / 2;
    return `M${x0},${y0 + h / 2} C${c},${y0 + h / 2} ${c},${y1 + h / 2} ${x1},${y1 + h / 2}`;
  };
  const lit = (n: { id: string; area: Area }) => (hover ? hover === n.id : !focus || focus === n.area);
  const hovered = laid.flatMap((g) => g.links).find((n) => n.id === hover);

  return (
    <div ref={ref} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label={`Where ${usd(total)} went: ${laid.flatMap((g) => g.links).map((n) => `${n.name} ${usd(n.usd)}`).join(', ')}`} className="block" onPointerLeave={() => { setHover(null); onFocus(null); }}>
        <m.g key={view.month} initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6 }}>
          {!small && laid.map((g) => <path key={g.name} d={ribbon(nodeW, g.start, colMid, g.midY, g.height)} fill={g.color} opacity={hover || focus ? 0.1 : 0.2} style={{ transition: 'opacity 200ms' }} />)}
          {laid.flatMap((g) => g.links).map((n) => (
            <path key={n.id} d={ribbon(colMid + nodeW, n.from, colEnd, n.y, n.h)} fill={n.color} opacity={lit(n) ? (hover || focus ? 0.5 : 0.3) : 0.08} style={{ transition: 'opacity 200ms' }} />
          ))}
        </m.g>
        {!still && (
          <g aria-hidden="true" pointerEvents="none">
            {laid.flatMap((g) => g.links).map((n, i) => {
              const path = middle(colMid + nodeW, n.from, colEnd, n.y, n.h);
              const count = Math.min(4, 1 + Math.round((n.usd / total) * 8));
              return Array.from({ length: count }, (_, k) => (
                <circle key={`${n.id}-${k}`} r={Math.min(3.5, Math.max(1.8, n.h / 5))} fill={n.color} opacity={lit(n) ? 0.9 : 0}>
                  <animateMotion dur="3.6s" begin={`${-(k * 3.6) / count - i * 0.37}s`} repeatCount="indefinite" path={path} />
                </circle>
              ));
            })}
          </g>
        )}
        {!small && <m.rect x={0} y={startTop} width={nodeW} height={wholeH} rx="3" fill="#1A1A1A" initial={still ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.7, ease: EASE }} />}
        {!small && (
          <text x={0} y={startTop - 10} style={{ fontSize: 13, fontWeight: 600, fill: '#1A1A1A' }}>
            {usd(total)}
          </text>
        )}
        {laid.map((g) => (
          <g key={g.name}>
            <rect x={colMid} y={g.midY} width={nodeW} height={Math.max(g.height, 2)} rx="3" fill={g.color} />
            <text x={colMid + nodeW + 8} y={g.midY - 6} style={{ fontSize: 12, fontWeight: 600, fill: '#1A1A1A' }}>
              {g.name} <tspan style={{ fontWeight: 400, fill: AXIS_TEXT }}>{usd(g.sum)}</tspan>
            </text>
          </g>
        ))}
        {laid.flatMap((g) => g.links).map((n) => (
          <g key={n.id} onPointerEnter={() => { setHover(n.id); onFocus(n.area); }} onPointerDown={() => setHover(n.id)}>
            <rect x={colMid + nodeW} y={n.mid - Math.max(n.h, 24) / 2} width={W - colMid - nodeW} height={Math.max(n.h, 24)} fill="transparent" />
            <rect x={colEnd} y={n.y} width={nodeW} height={Math.max(n.h, 2)} rx="3" fill={n.color} />
            <text x={colEnd + nodeW + 8} y={n.mid + 4} style={{ fontSize: 12, fill: '#1A1A1A' }}>
              {n.name.length > (small ? 13 : 22) ? `${n.name.slice(0, small ? 12 : 21)}…` : n.name}
            </text>
            <text x={W - 2} y={n.mid + 4} textAnchor="end" style={{ fontSize: 12, fontWeight: 600, fill: '#1A1A1A' }}>
              {small ? usd(n.usd).replace(' USD', '') : usd(n.usd)}
            </text>
          </g>
        ))}
      </svg>
      {hovered && (
        <Tooltip x={((colMid + colEnd) / 2 / W) * 100} y={(Math.max(hovered.mid - 10, 50) / H) * 100} width={260}>
          <Row color={hovered.color} name={hovered.name} value={usd(hovered.usd)} />
          <span className="text-gray-500">{Math.round((hovered.usd / total) * 100)}% of the month</span>
        </Tooltip>
      )}
    </div>
  );
}

const TONES = { ok: { fill: '#0aac23', track: '#e3f6e6' }, warning: { fill: '#fbb315', track: '#fef3d6' }, over: { fill: '#dc3c3d', track: '#fbe3e3' }, none: { fill: SPENT, track: '#e5effb' } } as const;

/** Spending against its limit: the full bar is the limit (or the forecast, when that is more). */
export function BudgetBar({ spent, forecast, limit, level, size = 'large', label }: { spent: number; forecast: number; limit: number | null; level: keyof typeof TONES; size?: 'large' | 'small'; label: string }) {
  const still = useReducedMotion();
  const whole = Math.max(limit ?? 0, forecast, spent, 0.01);
  const share = (v: number) => `${Math.min(100, (v / whole) * 100)}%`;
  const tone = TONES[level];
  const large = size === 'large';
  const grow = (to: string, delay = 0) => ({ initial: still ? false : { width: 0 }, animate: { width: to }, transition: { duration: 1.1, delay, ease: EASE } }) as const;
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={Math.round(limit ?? whole)} aria-valuenow={Math.round(Math.min(spent, limit ?? whole))} aria-valuetext={limit ? `${usd(spent)} of ${usd(limit)}, forecast ${usd(forecast)}` : usd(spent)} className={`relative ${large ? 'h-4' : 'h-2'}`}>
      <div className="absolute inset-0 overflow-hidden rounded-full" style={{ background: tone.track }}>
        <m.div className="absolute inset-y-0 left-0" style={{ background: `repeating-linear-gradient(135deg, ${tone.fill}66 0 4px, transparent 4px 8px)` }} {...grow(share(forecast), 0.25)} />
        <m.div className="absolute inset-y-0 left-0 rounded-full" style={{ background: tone.fill }} {...grow(share(spent))} />
      </div>
      {limit !== null && forecast > limit && <span className={`absolute -inset-y-1 w-0.5 rounded bg-gray-900`} style={{ left: share(limit) }} title={`Budget ${usd(limit)}`} />}
    </div>
  );
}

export function ChartCard({ title, note, actions, children }: { title: string; note?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          {note && <p className="mt-0.5 text-sm text-gray-500">{note}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
