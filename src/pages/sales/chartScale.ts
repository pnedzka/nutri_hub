// Colours and the axis rule of the Sales performance charts (charts.tsx).

export const SERIES_1 = '#257de0';
export const SERIES_2 = '#f47230';
export const REFERENCE = '#9ca3af';

export const GRID = '#eef0f3';
export const AXIS_TEXT = '#6b7280';

/** A nice upper bound for the axis: 1, 2 or 5 × 10^n above the maximum. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= max) return m * step;
  return 10 * step;
}

