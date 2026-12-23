import { formatWholeMoney } from '../../../shared/format.ts';

/** "1 234 567 EUR": sums on the tiles are in whole euros. */
export const formatEur = (value: number) => formatWholeMoney(value);

/** "+3", "−2", "±0": a change against the previous month. */
export function formatChange(now: number, before: number): string {
  const diff = now - before;
  if (diff === 0) return '±0';
  return diff > 0 ? `+${diff}` : `−${Math.abs(diff)}`;
}
