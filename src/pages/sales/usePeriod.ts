import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { periodFromSearch, periodSearch, todayInPoland, type ChosenPeriod } from '../../../shared/salesApi.ts';

// The period of Sales performance (owner's decision of 4.12.2026): shortcuts and a custom range, kept in the address
// (?period=last-month or ?from=…&to=…), so a link opens the same numbers and a trader's report keeps the period.

/** The period in the address; `query` is what the API and the links get ("" for the default). */
export function usePeriod() {
  const [params, setParams] = useSearchParams();
  const today = todayInPoland();
  const period = useMemo(() => periodFromSearch(params, today), [params, today]);
  const query = periodSearch(period);
  const apiQuery = `&from=${period.from}&to=${period.to}`;
  const choose = (next: ChosenPeriod) => {
    const search = periodSearch(next);
    setParams(new URLSearchParams(search), { replace: true });
  };
  return { period, query, apiQuery, choose, today };
}

/** "?period=…" for a link, or "" for the default period. */
export const withQuery = (path: string, query: string) => (query ? `${path}?${query}` : path);
