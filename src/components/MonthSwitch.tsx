import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthLabel, shiftMonth } from '../../shared/dashboard';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';
const ARROW = `inline-flex h-11 w-11 sm:h-8 sm:w-8 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent ${FOCUS}`;

interface PeriodSwitchProps {
  label: string;
  /** What the arrows move by, for screen readers: "Previous month". */
  unit: 'month' | 'week' | 'quarter';
  onPrevious: () => void;
  onNext: () => void;
  first?: boolean;
  last?: boolean;
  /** Back to the current period; only when another one is shown. */
  onToday?: () => void;
  /** Where the switch stands: "Today" appears on the outer side, so the arrows never move under the pointer. */
  align?: 'left' | 'right';
  /** The month as the heading of the page (the Calendar, Leave and Tool invoices), not of a widget. */
  heading?: boolean;
  /** A short label ("Nov 2026"), so the switch stays next to the title of a narrow widget. */
  short?: boolean;
}

/** ‹ November 2026 › and "Today": the one switch of months and weeks (review of the views, 23.12.2026). */
export function PeriodSwitch({ label, unit, onPrevious, onNext, first, last, onToday, align = 'right', heading, short }: PeriodSwitchProps) {
  const Label = heading ? 'h2' : 'span';
  const today = onToday && (
    <button type="button" onClick={onToday} className={`mx-1 inline-flex h-11 items-center rounded-lg px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 sm:h-8 pointer-coarse:h-11 ${FOCUS}`}>
      Today
    </button>
  );
  return (
    <div className="flex items-center gap-1">
      {align === 'right' && today}
      <button type="button" className={ARROW} onClick={onPrevious} disabled={first} aria-label={`Previous ${unit}`}>
        <ChevronLeft size={16} />
      </button>
      <Label className={`text-center ${heading ? 'min-w-[9.5rem] text-base font-semibold text-gray-900' : `${short ? 'min-w-[4.5rem]' : 'min-w-[8.5rem]'} text-sm font-medium text-gray-700`}`} aria-live="polite">
        {label}
      </Label>
      <button type="button" className={ARROW} onClick={onNext} disabled={last} aria-label={`Next ${unit}`}>
        <ChevronRight size={16} />
      </button>
      {align === 'left' && today}
    </div>
  );
}

interface MonthSwitchProps {
  month: string;
  onChange: (month: string) => void;
  /** The first and the last month that can be shown (YYYY-MM). */
  min?: string;
  max?: string;
  /** The current month: gives the "Today" button. */
  today?: string;
  align?: 'left' | 'right';
  heading?: boolean;
  short?: boolean;
}

export function MonthSwitch({ month, onChange, min, max, today, align, heading, short }: MonthSwitchProps) {
  return (
    <PeriodSwitch
      label={monthLabel(month, short ? 'short' : 'long')}
      unit="month"
      onPrevious={() => onChange(shiftMonth(month, -1))}
      onNext={() => onChange(shiftMonth(month, 1))}
      first={min !== undefined && month <= min}
      last={max !== undefined && month >= max}
      onToday={today && month !== today ? () => onChange(today) : undefined}
      align={align}
      heading={heading}
      short={short}
    />
  );
}
