import { useState, type FormEvent } from 'react';
import { CalendarRange } from 'lucide-react';
import { PERIOD_MIN_DATE, PERIOD_PRESETS, periodProblem, rangeLabel, type SalesPeriod } from '../../../shared/salesApi.ts';
import { usePeriod } from './usePeriod';

// Shortcuts and a custom range (owner's decision of 4.12.2026); the period itself lives in the address (usePeriod).

const chip = (active: boolean) =>
  `inline-flex min-h-9 items-center rounded-full border px-3 text-sm pointer-coarse:min-h-11 ${
    active ? 'border-[#CC1F1F] bg-red-50 font-medium text-[#CC1F1F]' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:text-gray-900'
  }`;

export function PeriodPicker({ shown }: { shown?: SalesPeriod | null }) {
  const { period, choose, today } = usePeriod();
  const [custom, setCustom] = useState(period.preset === 'custom');
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [problem, setProblem] = useState<string | null>(null);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const p = periodProblem(from, to);
    setProblem(p);
    if (!p) choose({ preset: 'custom', from, to });
  };

  return (
    <section aria-label="Period" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarRange size={18} className="shrink-0 text-gray-400" aria-hidden="true" />
        {PERIOD_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={chip(!custom && period.preset === p.id)}
            aria-pressed={!custom && period.preset === p.id}
            onClick={() => {
              setCustom(false);
              setProblem(null);
              choose({ preset: p.id, from: '', to: '' });
            }}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          className={chip(custom)}
          aria-pressed={custom}
          aria-expanded={custom}
          onClick={() => {
            setFrom(period.from);
            setTo(period.to);
            setCustom(true);
          }}
        >
          Custom
        </button>
      </div>
      {custom && (
        <form onSubmit={apply} className="flex flex-wrap items-end gap-3" noValidate>
          <label className="flex flex-col text-xs font-medium text-gray-500">
            From
            <input
              type="date"
              className="mt-1 min-h-11 rounded-lg border border-gray-200 bg-white px-3 text-base text-gray-900 md:min-h-9 md:text-sm"
              value={from}
              min={PERIOD_MIN_DATE}
              max={today}
              onChange={(e) => setFrom(e.target.value)}
              required
            />
          </label>
          <label className="flex flex-col text-xs font-medium text-gray-500">
            To
            <input
              type="date"
              className="mt-1 min-h-11 rounded-lg border border-gray-200 bg-white px-3 text-base text-gray-900 md:min-h-9 md:text-sm"
              value={to}
              min={PERIOD_MIN_DATE}
              onChange={(e) => setTo(e.target.value)}
              required
            />
          </label>
          <button type="submit" className="min-h-11 rounded-lg bg-[#CC1F1F] px-4 text-sm font-medium text-white hover:bg-[#B01A1A] md:min-h-9">
            Show
          </button>
          {problem && (
            <p role="alert" className="w-full text-sm text-red-700">
              {problem}
            </p>
          )}
        </form>
      )}
      <p className="text-xs text-gray-500">
        {rangeLabel((shown ?? period).from, (shown ?? period).to)}
        {shown && (
          <>
            {' '}
            · compared with {rangeLabel(shown.prevFrom, shown.prevTo)}
          </>
        )}
      </p>
    </section>
  );
}
