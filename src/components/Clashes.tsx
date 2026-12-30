import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { conflictText, type ConflictCheck } from '../../shared/calendarConflicts';

/**
 * What the calendars say about the chosen time (interviews 13.12.2026; every event, meetings with clients and leave
 * from 30.12.2026). Clashes are a warning; `blocked` is a meeting that cannot be saved at this time.
 */
export function Clashes({ check, checking, ready, hint = 'Choose the date and time to check the calendars.', checked = 'Leave, interviews and meetings with clients', anyway = 'You can still save it.', note, withDay }: {
  check: ConflictCheck | null;
  checking: boolean;
  ready: boolean;
  /** Before there is anything to check. */
  hint?: string;
  /** Which calendars were read. */
  checked?: string;
  anyway?: string;
  note?: string;
  /** The range covers several days: say which. */
  withDay?: boolean;
}) {
  if (!ready) return hint ? <p className="text-xs text-gray-500">{hint}</p> : null;
  if (!check) return <p className="text-xs text-gray-500">{checking ? 'Checking the calendars…' : 'The calendars could not be checked.'}</p>;
  if (check.blocked)
    return (
      <div className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" />
        <span>{check.blocked}</span>
      </div>
    );
  const read = `Checked: ${check.calendarChecked ? 'the company calendar, ' : ''}${checked}. ${check.calendarChecked ? 'Private calendars are not visible.' : 'The company calendar is checked in the production Intranet only.'}${note ? ` ${note}` : ''}`;
  if (!check.conflicts.length)
    return (
      <div className="flex items-start gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
        <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
        <span>
          No clashes found.
          <span className="block text-xs text-green-700">{read}</span>
        </span>
      </div>
    );
  return (
    <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div className="min-w-0">
        <p className="font-medium">
          {check.conflicts.length} clash{check.conflicts.length === 1 ? '' : 'es'} {withDay ? 'in these days' : 'at this time'}
        </p>
        <ul className="mt-1 list-disc pl-4 [overflow-wrap:anywhere]">
          {check.conflicts.map((x, n) => (
            <li key={n}>{conflictText(x, withDay)}</li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-amber-800">
          {anyway} {read}
        </p>
      </div>
    </div>
  );
}
