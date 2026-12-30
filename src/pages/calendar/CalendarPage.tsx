import { useEffect, useState } from 'react';
import { Route, Routes, useSearchParams } from 'react-router-dom';
import { CalendarDays, CalendarPlus, Check, Handshake, Repeat } from 'lucide-react';
import { LABEL_COLORS, calendarDays, dayOf, isDay, monthGrid, monthOf, type CalendarItem, type CalendarLabel, type CalendarWeek } from '../../../shared/dashboard';
import { Button } from '../../components/Button';
import { MonthSwitch } from '../../components/MonthSwitch';
import { Card } from '../../components/Card';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { api } from '../../lib/api';
import { WidgetState } from '../home/Widget';
import { when } from '../home/calendarFormat';
import type { useEventPeek } from '../home/EventPeek';
import { useEventDialogs } from '../home/useEventDialogs';
import { Labels } from './Labels';
import { ErrorNote } from '../../components/States';

// The Calendar module (owner's decision of 9.12.2026): the month of the company calendar (holidays, who is away and
// the Google Calendar events this person may see, as in the home page widget) and its settings: Labels for
// administrators and "Manage calendar labels". The home page widget keeps the week and "Add event".

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** The calendar for whole weeks of a month, from the same API as the widget (`days`, up to six weeks). */
function useMonth(month: string) {
  const { from, days } = monthGrid(month);
  const [state, setState] = useState<{ key: string; data: CalendarWeek | null; error: string | null }>({ key: '', data: null, error: null });
  const [round, setRound] = useState(0);
  const key = `${from}:${days}:${round}`;
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ resource: 'dashboard', widget: 'calendar', from, days: String(days) });
    api<CalendarWeek>(`/api/people?${query}`, { signal: controller.signal })
      .then((data) => setState({ key, data, error: null }))
      .catch((error: Error) => {
        if (error.name !== 'AbortError') setState({ key, data: null, error: error.message });
      });
    return () => controller.abort();
  }, [key, from, days]);
  // After a change the old data stays on screen until the new arrives.
  const same = state.key.startsWith(`${from}:${days}:`);
  return { data: same ? state.data : null, error: state.key === key ? state.error : null, reload: () => setRound((r) => r + 1) };
}

const STYLE: Record<CalendarItem['kind'], string> = {
  holiday: 'bg-[#CC1F1F]/10 text-[#CC1F1F]',
  absence: 'bg-amber-50 text-amber-900',
  remote: 'bg-sky-50 text-sky-900',
  event: 'bg-[#F5F5F5] text-gray-800 hover:bg-gray-200/60',
  meeting: 'bg-violet-50 text-violet-900 border-l-4 border-violet-500 hover:bg-violet-100/70',
};

type Peek = ReturnType<typeof useEventPeek>['bind'];

function Chip({ item, label, day, onOpen, peek }: { item: CalendarItem; label?: CalendarLabel; day: string; onOpen: (item: CalendarItem) => void; peek: Peek }) {
  const opens = item.kind === 'event' || item.kind === 'meeting';
  const text = (
    <>
      {opens && !item.allDay && <span className="text-gray-500">{when(item, day).split('–')[0]} </span>}
      <span className="font-medium">{item.title}</span>
      {item.meeting?.heldAt && <Check size={10} className="ml-1 inline align-[-1px] text-green-700" aria-label="It took place" />}
      {item.recurring && <Repeat size={10} className="ml-1 inline align-[-1px] text-gray-400" aria-label="Repeats" />}
      {item.detail && <span className="opacity-80"> · {item.detail}</span>}
    </>
  );
  const className = `block w-full truncate md:max-lg:whitespace-normal md:max-lg:[overflow-wrap:anywhere] rounded px-1.5 py-1 text-left text-xs ${STYLE[item.kind]} ${label ? 'border-l-4' : ''}`;
  const style = label ? { borderLeftColor: LABEL_COLORS[label.color].hex } : undefined;
  return (
    <li data-kind={item.kind}>
      {opens ? (
        // The title attribute is gone: the card on hover shows the whole event (10.12.2026).
        <button
          type="button"
          {...peek(item)}
          onClick={() => onOpen(item)}
          aria-haspopup="dialog"
          aria-label={`Details of ${item.title}`}
          className={`${className} touch-compact min-h-11 md:min-h-8 lg:min-h-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]`}
          style={style}
        >
          {text}
        </button>
      ) : (
        <p className={className} title={item.detail ? `${item.title} · ${item.detail}` : item.title}>{text}</p>
      )}
    </li>
  );
}

function MonthView({ data, month, today, onOpen, labelOf, peek }: {
  data: CalendarWeek;
  month: string;
  today: string;
  onOpen: (item: CalendarItem) => void;
  peek: Peek;
  labelOf: (item: CalendarItem) => CalendarLabel | undefined;
}) {
  const days = calendarDays(data.from, data.items, data.days ?? 7);
  const inMonth = (day: string) => day.startsWith(month);
  const empty = days.filter((d) => inMonth(d.day)).every((d) => d.items.length === 0);
  return (
    <Card className="overflow-hidden">
      <div className="hidden grid-cols-7 border-b border-gray-100 md:grid" aria-hidden="true">
        {WEEKDAYS.map((w) => (
          <p key={w} className="px-2 py-2 text-xs font-semibold uppercase tracking-wider text-gray-500">{w}</p>
        ))}
      </div>
      {empty && <p className="px-4 py-6 text-center text-sm text-gray-500 md:hidden">Nothing in the calendar this month.</p>}
      {/* On a phone only the days with entries, as a list; on a tablet and a computer the whole month as a grid. */}
      <ol className="grid grid-cols-1 md:grid-cols-7" data-testid="calendar-month">
        {days.map(({ day, items }) => (
          <li
            key={day}
            aria-label={DAY.format(new Date(`${day}T00:00:00Z`))}
            className={`min-w-0 border-gray-100 px-4 py-3 md:min-h-28 md:border-b md:border-r md:px-1.5 md:py-1.5 md:[&:nth-child(7n)]:border-r-0 ${
              items.length && inMonth(day) ? 'border-b' : 'hidden md:block'
            } ${inMonth(day) ? '' : 'md:bg-gray-50/70'}`}
          >
            <p className={`mb-1 text-xs font-semibold ${day === today ? 'text-[#CC1F1F]' : inMonth(day) ? 'text-gray-700' : 'text-gray-400'}`}>
              <span className="md:hidden">{day === today ? 'Today · ' : ''}{DAY.format(new Date(`${day}T00:00:00Z`))}</span>
              <span className={`hidden md:inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 ${day === today ? 'bg-[#CC1F1F] text-white' : ''}`}>
                {Number(day.slice(8))}
              </span>
            </p>
            {items.length > 0 && (
              <ul className="space-y-1">
                {items.map((item) => (
                  <Chip key={item.id} item={item} label={labelOf(item)} day={day} onOpen={onOpen} peek={peek} />
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}

const NOTE: Record<'off' | 'error', string> = {
  off: 'The company Google Calendar is not connected here.',
  error: 'The company Google Calendar did not answer. Try again later.',
};

export function CalendarPage() {
  const today = dayOf(new Date());
  const current = monthOf(new Date());
  // A link from an invitation (bell, e-mail): /calendar?event=event-<id>&day=YYYY-MM-DD opens its month and details.
  const [params, setParams] = useSearchParams();
  const linkedDay = params.get('day');
  const linked = params.get('event');
  const [month, setMonth] = useState(linkedDay && isDay(linkedDay) ? linkedDay.slice(0, 7) : current);
  const { data, error, reload } = useMonth(month);
  const labels = data?.labels ?? [];
  // A new event starts on today's date in this month, else on the 1st of the month shown.
  const { add, addMeeting, open, labelOf, peek, dialogs } = useEventDialogs({ day: month === current ? today : `${month}-01`, labels, people: data?.people, reload });
  useEffect(() => {
    if (!linked || !data) return;
    // A repeating event: its occurrence on that day (Google's ids: <series>_<time>).
    const found = data.items.find((i) => i.id === linked || (i.id.startsWith(`${linked}_`) && (!linkedDay || i.start.startsWith(linkedDay) || dayOf(new Date(i.start)) === linkedDay)))
      ?? data.items.find((i) => i.id.startsWith(`${linked}_`));
    if (found) open(found);
    setParams({}, { replace: true });
  }, [linked, linkedDay, data, open, setParams]);
  const tabs = [
    { to: '/calendar', label: 'Month', show: true },
    { to: '/calendar/labels', label: 'Labels', show: Boolean(data?.canManageLabels) },
  ].filter((t) => t.show);

  const showsMeetings = Boolean(data?.canAddMeeting || data?.items.some((i) => i.kind === 'meeting'));

  const month_view = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MonthSwitch month={month} onChange={setMonth} today={current} align="left" heading />
        <div className="flex flex-wrap gap-2">
          {data?.canAddMeeting && (
            <Button variant={data.canAdd ? 'secondary' : 'primary'} onClick={addMeeting}>
              <Handshake size={16} /> Add client meeting
            </Button>
          )}
          {data?.canAdd && (
            <Button onClick={add}>
              <CalendarPlus size={16} /> Add event
            </Button>
          )}
        </div>
      </div>
      {error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !data ? (
        <WidgetState kind="loading" />
      ) : (
        <>
          <MonthView data={data} month={month} today={today} onOpen={open} labelOf={labelOf} peek={peek} />
          {(labels.length > 0 || showsMeetings) && (
            <ul className="flex flex-wrap gap-3 text-xs text-gray-600" aria-label="Labels">
              {showsMeetings && (
                <li className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm bg-violet-500" /> Client meeting
                </li>
              )}
              {labels.map((l) => (
                <li key={l.id} className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: LABEL_COLORS[l.color].hex }} /> {l.name}
                </li>
              ))}
            </ul>
          )}
          {(data.google === 'off' || data.google === 'error') && <p className="text-xs text-gray-500">{NOTE[data.google]}</p>}
        </>
      )}
      {dialogs}
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Calendar" icon={CalendarDays} />
      {tabs.length > 1 && <ModuleTabs label="Calendar" tabs={tabs} />}
      <Routes>
        <Route index element={month_view} />
        <Route path="labels" element={data?.canManageLabels ? <Labels labels={labels} onChanged={reload} /> : data || error ? <p className="text-sm text-gray-500">Only administrators and people with “Manage calendar labels” keep the labels.</p> : <WidgetState kind="loading" />} />
      </Routes>
    </div>
  );
}
