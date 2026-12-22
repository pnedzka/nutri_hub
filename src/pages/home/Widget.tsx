import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import { monthLabel, shiftMonth } from '../../../shared/dashboard';

/**
 * One widget of the home page: a white card with a title row; the content decides the rest. A `collapsed` widget
 * starts as its title row only (e.g. Office door codes, owner's request of 3.12.2026); the title opens it.
 */
export function Widget({ id, title, icon: Icon, action, className = '', collapsed = false, children }: {
  id: string;
  title: string;
  icon: LucideIcon;
  /** Right side of the title row, e.g. the month switch; shown only while the widget is open. */
  action?: ReactNode;
  className?: string;
  /** Starts closed; the title row opens and closes it. */
  collapsed?: boolean;
  children: ReactNode;
}) {
  const collapsible = collapsed;
  const [open, setOpen] = useState(!collapsed);
  const heading = (
    <>
      <Icon size={16} className="shrink-0 text-[#CC1F1F]" aria-hidden="true" />
      {title}
    </>
  );
  return (
    <section aria-labelledby={`widget-${id}`} className={`flex flex-col rounded-xl border border-gray-100 bg-white shadow-sm ${className}`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5 ${open ? 'border-b border-gray-100' : ''}`}>
        <h2 id={`widget-${id}`} className="text-sm font-semibold text-gray-900">
          {collapsible ? (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              aria-controls={`widget-body-${id}`}
              className="-mx-1 inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-2 rounded-lg px-1 hover:text-[#CC1F1F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
            >
              {heading}
              <ChevronDown size={16} className={`text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
          ) : (
            /* The icon stays by the first line of a title that wraps on a phone. */
            <span className="inline-flex items-start gap-2 [&>svg]:mt-0.5">{heading}</span>
          )}
        </h2>
        {open && action}
      </div>
      {open && (
        <div id={`widget-body-${id}`} className="flex-1 px-4 py-4 sm:px-5">
          {children}
        </div>
      )}
    </section>
  );
}

const ARROW =
  'inline-flex h-11 w-11 sm:h-8 sm:w-8 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';

/** ‹ November 2026 › — no months in the future. */
export function MonthSwitch({ month, current, onChange }: { month: string; current: string; onChange: (month: string) => void }) {
  return (
    <div className="flex items-center gap-1">
      <button type="button" className={ARROW} onClick={() => onChange(shiftMonth(month, -1))} aria-label="Previous month">
        <ChevronLeft size={16} />
      </button>
      <span className="min-w-[8.5rem] text-center text-sm font-medium text-gray-700" aria-live="polite">
        {monthLabel(month)}
      </span>
      <button type="button" className={ARROW} onClick={() => onChange(shiftMonth(month, 1))} disabled={month >= current} aria-label="Next month">
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

/** Loading, error and empty states shared by the widgets. */
export function WidgetState({ kind, children }: { kind: 'loading' | 'error' | 'empty'; children?: ReactNode }) {
  if (kind === 'loading') {
    return (
      <div className="flex items-center justify-center py-8 text-sm text-gray-500">
        <span className="mr-3 h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-[#CC1F1F]" aria-hidden="true" />
        Loading…
      </div>
    );
  }
  return <p className={`py-6 text-center text-sm ${kind === 'error' ? 'text-red-700' : 'text-gray-500'}`}>{children}</p>;
}
