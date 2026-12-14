import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// Small SVG charts of Sales performance, without a chart library. Rules (dataviz guide): one axis, thin marks,
// rounded data ends, recessive grid, a hover tooltip on every mark, a legend when there is more than one series,
// text in text colours (never the series colour), a table of the same numbers elsewhere on the page.

import { AXIS_TEXT, GRID, REFERENCE, SERIES_1, niceMax } from './chartScale';


/**
 * The chart's width in CSS pixels, so the drawing uses the real width and the 11 px labels stay 11 px on a phone
 * (a fixed viewBox scaled down to a phone made them unreadable).
 */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(Math.round(el.clientWidth), 260));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  // x and y in % of the chart box; the box keeps it inside the chart.
  const left = Math.min(Math.max(x, 12), 88);
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800 shadow-md"
      style={{ left: `${left}%`, top: `${y}%`, maxWidth: width }}
    >
      {children}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
      {items.map((i) => (
        <li key={i.label} className="inline-flex items-center gap-1.5">
          <svg width="16" height="8" aria-hidden="true">
            {i.dashed ? (
              <line x1="0" y1="4" x2="16" y2="4" stroke={i.color} strokeWidth="2" strokeDasharray="3 2" />
            ) : (
              <rect x="0" y="0" width="16" height="8" rx="2" fill={i.color} />
            )}
          </svg>
          {i.label}
        </li>
      ))}
    </ul>
  );
}

interface BarPoint {
  label: string;
  value: number;
  /** A reference line value at this bar (e.g. the team average), drawn as a dashed line. */
  reference?: number | null;
  tooltip: ReactNode;
}

/** Vertical bars over time (one series), optionally with a dashed reference line (another series on the same axis). */
export function BarChart({ points, format, ariaLabel, height = 260 }: { points: BarPoint[]; format: (v: number) => string; ariaLabel: string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const { ref, width: W } = useWidth(900);
  const H = W < 480 ? Math.round(height * 0.8) : height;
  const pad = { top: 12, right: 8, bottom: 24, left: 48 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  // On a narrow screen every second month gets a label.
  const labelEvery = innerW / Math.max(points.length, 1) < 34 ? 2 : 1;
  const max = niceMax(Math.max(...points.map((p) => Math.max(p.value, p.reference ?? 0)), 0));
  const y = (v: number) => pad.top + innerH - (v / max) * innerH;
  const slot = innerW / Math.max(points.length, 1);
  const barW = Math.min(36, slot * 0.6);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const refs = points.map((p, i) => (p.reference == null ? null : `${pad.left + slot * i + slot / 2},${y(p.reference)}`)).filter(Boolean);
  const h = hover == null ? null : points[hover];

  return (
    <div ref={ref} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={W - pad.right} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth="1" />
            <text x={pad.left - 6} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill={AXIS_TEXT}>
              {format(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const x = pad.left + slot * i + (slot - barW) / 2;
          const top = y(p.value);
          const barH = Math.max(pad.top + innerH - top, p.value > 0 ? 1 : 0);
          const r = Math.min(4, barH / 2, barW / 2);
          return (
            <g key={p.label + i}>
              {barH > 0 && (
                <path
                  d={`M${x},${top + barH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + barH} Z`}
                  fill={SERIES_1}
                  opacity={hover == null || hover === i ? 1 : 0.55}
                />
              )}
              {(i % labelEvery === 0 || i === points.length - 1) && (
                <text x={pad.left + slot * i + slot / 2} y={H - 6} textAnchor="middle" fontSize="11" fill={AXIS_TEXT}>
                  {p.label}
                </text>
              )}
              {/* The hit area is the whole column, bigger than the bar. */}
              <rect x={pad.left + slot * i} y={pad.top} width={slot} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
            </g>
          );
        })}
        {refs.length > 1 && <polyline points={refs.join(' ')} fill="none" stroke={REFERENCE} strokeWidth="2" strokeDasharray="4 3" pointerEvents="none" />}
      </svg>
      {h && hover != null && (
        <Tooltip x={((pad.left + slot * hover + slot / 2) / W) * 100} y={(y(Math.max(h.value, h.reference ?? 0)) / H) * 100} width={220}>
          {h.tooltip}
        </Tooltip>
      )}
    </div>
  );
}

/** Two percentage lines over time (0–100 %), same axis. */
export function PercentLines({
  labels,
  series,
  ariaLabel,
  tooltip,
}: {
  labels: string[];
  series: { name: string; color: string; values: (number | null)[] }[];
  ariaLabel: string;
  tooltip: (i: number) => ReactNode;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const { ref, width: W } = useWidth(900);
  const H = W < 480 ? 200 : 240;
  const pad = { top: 12, right: 12, bottom: 24, left: 40 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const n = labels.length;
  const x = (i: number) => pad.left + (n <= 1 ? innerW / 2 : (innerW * i) / (n - 1));
  const y = (v: number) => pad.top + innerH - (Math.min(Math.max(v, 0), 100) / 100) * innerH;
  return (
    <div ref={ref} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {[0, 25, 50, 75, 100].map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={W - pad.right} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text x={pad.left - 6} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill={AXIS_TEXT}>
              {t}%
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % Math.ceil(n / (W < 480 ? 3 : 6)) === 0 || i === n - 1 ? (
            <text key={l + i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fontSize="11" fill={AXIS_TEXT}>
              {l}
            </text>
          ) : null,
        )}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} stroke="#d1d5db" />}
        {series.map((s) => {
          // Gaps where a week has no value: separate segments.
          const segments: string[][] = [[]];
          s.values.forEach((v, i) => {
            if (v == null) segments.push([]);
            else segments[segments.length - 1].push(`${x(i)},${y(v)}`);
          });
          return (
            <g key={s.name}>
              {segments.filter((seg) => seg.length > 1).map((seg, k) => (
                <polyline key={k} points={seg.join(' ')} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />
              ))}
              {s.values.map((v, i) =>
                v == null ? null : <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : 3} fill={s.color} stroke="#fff" strokeWidth="2" />,
              )}
            </g>
          );
        })}
        {labels.map((l, i) => (
          <rect
            key={`hit-${l}-${i}`}
            x={x(i) - innerW / Math.max(n - 1, 1) / 2}
            y={pad.top}
            width={innerW / Math.max(n - 1, 1)}
            height={innerH}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onClick={() => setHover(i)}
          />
        ))}
      </svg>
      {hover != null && (
        <Tooltip x={(x(hover) / W) * 100} y={10} width={240}>
          {tooltip(hover)}
        </Tooltip>
      )}
    </div>
  );
}

/** One dot per trader: activity (x) against effectiveness (y, %), names next to the dots. */
export function Scatter({
  points,
  xLabel,
  yLabel,
  ariaLabel,
}: {
  points: { id: string; name: string; x: number; y: number; tooltip: ReactNode }[];
  xLabel: string;
  yLabel: string;
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const { ref, width: W } = useWidth(460);
  const H = 300;
  const pad = { top: 16, right: 24, bottom: 40, left: 48 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const maxX = niceMax(Math.max(...points.map((p) => p.x), 0));
  const px = (v: number) => pad.left + (v / maxX) * innerW;
  const py = (v: number) => pad.top + innerH - (Math.min(Math.max(v, 0), 100) / 100) * innerH;
  const h = points.find((p) => p.id === hover);
  return (
    <div ref={ref} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {[0, 25, 50, 75, 100].map((t) => (
          <g key={`y${t}`}>
            <line x1={pad.left} x2={W - pad.right} y1={py(t)} y2={py(t)} stroke={GRID} />
            <text x={pad.left - 6} y={py(t)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill={AXIS_TEXT}>
              {t}%
            </text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text key={`x${f}`} x={px(f * maxX)} y={pad.top + innerH + 16} textAnchor="middle" fontSize="11" fill={AXIS_TEXT}>
            {Math.round(f * maxX)}
          </text>
        ))}
        <text x={pad.left + innerW / 2} y={H - 4} textAnchor="middle" fontSize="11" fill={AXIS_TEXT}>
          {xLabel}
        </text>
        <text x={12} y={pad.top + innerH / 2} textAnchor="middle" fontSize="11" fill={AXIS_TEXT} transform={`rotate(-90 12 ${pad.top + innerH / 2})`}>
          {yLabel}
        </text>
        {points.map((p) => (
          <g key={p.id} onMouseEnter={() => setHover(p.id)} onClick={() => setHover(p.id)}>
            <circle cx={px(p.x)} cy={py(p.y)} r="14" fill="transparent" />
            <circle cx={px(p.x)} cy={py(p.y)} r={hover === p.id ? 7 : 5} fill={SERIES_1} stroke="#fff" strokeWidth="2" />
            <text x={px(p.x) + (px(p.x) > W - 120 ? -9 : 9)} y={py(p.y)} textAnchor={px(p.x) > W - 120 ? 'end' : 'start'} dominantBaseline="middle" fontSize="11" fill="#374151">
              {p.name}
            </text>
          </g>
        ))}
      </svg>
      {h && (
        <Tooltip x={(px(h.x) / W) * 100} y={(py(h.y) / H) * 100 - 3} width={240}>
          {h.tooltip}
        </Tooltip>
      )}
    </div>
  );
}

/** A tiny 12-month line for the ranking (no axis; the numbers are in the trader's report). */
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const W = 84;
  const H = 24;
  const max = Math.max(...values, 0) || 1;
  const pts = values.map((v, i) => `${(i / Math.max(values.length - 1, 1)) * (W - 4) + 2},${H - 2 - (v / max) * (H - 4)}`);
  return (
    <svg width={W} height={H} role="img" aria-label={label} className="shrink-0">
      <polyline points={pts.join(' ')} fill="none" stroke={SERIES_1} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

/** A horizontal share bar (0–100 %) for lists. */
export function ShareBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="h-2 w-full rounded-full bg-gray-100" role="img" aria-label={label}>
      <div className="h-2 rounded-full" style={{ width: `${Math.min(Math.max(value, 0), 100)}%`, background: SERIES_1 }} />
    </div>
  );
}

/**
 * A result against two goals (break-even: solid mark, target: dashed mark). The bar runs to the largest of the result
 * and the goals, so a result above the target fills it and both marks stay visible.
 */
export function GoalBar({ value, breakEven, target, label }: { value: number; breakEven: number | null; target: number | null; label: string }) {
  const max = Math.max(value, breakEven ?? 0, target ?? 0) || 1;
  const at = (v: number) => `${Math.min(Math.max((v / max) * 100, 0), 100)}%`;
  return (
    <div className="relative h-3 w-full" role="img" aria-label={label}>
      <div className="absolute inset-x-0 inset-y-0.5 rounded-full bg-gray-100" />
      <div className="absolute inset-y-0.5 left-0 rounded-full" style={{ width: at(value), background: SERIES_1 }} />
      {target != null && <div className="absolute inset-y-0 -ml-px border-l-2 border-dashed" style={{ left: at(target), borderColor: REFERENCE }} />}
      {breakEven != null && <div className="absolute inset-y-0 -ml-px w-0.5 rounded bg-gray-900" style={{ left: at(breakEven) }} />}
    </div>
  );
}

/** The legend of GoalBar. */
export function GoalLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
      <li className="inline-flex items-center gap-1.5">
        <svg width="16" height="8" aria-hidden="true">
          <rect x="0" y="0" width="16" height="8" rx="2" fill={SERIES_1} />
        </svg>
        Margin
      </li>
      <li className="inline-flex items-center gap-1.5">
        <svg width="6" height="12" aria-hidden="true">
          <rect x="2" y="0" width="2" height="12" rx="1" fill="#111827" />
        </svg>
        Break-even
      </li>
      <li className="inline-flex items-center gap-1.5">
        <svg width="6" height="12" aria-hidden="true">
          <line x1="3" y1="0" x2="3" y2="12" stroke={REFERENCE} strokeWidth="2" strokeDasharray="3 2" />
        </svg>
        Target
      </li>
    </ul>
  );
}
