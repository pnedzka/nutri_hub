import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, CalendarPlus, Check, Handshake, MapPin, Repeat } from 'lucide-react';
import { CALENDAR_DAYS, LABEL_COLORS, calendarDays, dayOf, mapsLink, shiftDay, type CalendarItem, type CalendarLabel, type CalendarWeek } from '../../../shared/dashboard';
import { when } from './calendarFormat';
import type { useEventPeek } from './EventPeek';
import { useEventDialogs } from './useEventDialogs';
import { useWidget } from './useWidget';
import { PeriodSwitch } from '../../components/MonthSwitch';
import { Widget, WidgetState } from './Widget';

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** ‹ 24 Nov – 30 Nov › and "Today" when another week is shown. */
function WeekSwitch({ from, today, onChange }: { from: string; today: string; onChange: (from: string) => void }) {
  return (
    <PeriodSwitch
      label={`${DAY.format(utc(from))} – ${DAY.format(utc(shiftDay(from, CALENDAR_DAYS - 1)))}`}
      unit="week"
      onPrevious={() => onChange(shiftDay(from, -CALENDAR_DAYS))}
      onNext={() => onChange(shiftDay(from, CALENDAR_DAYS))}
      onToday={from !== today ? () => onChange(today) : undefined}
    />
  );
}

const STYLE: Record<CalendarItem['kind'], string> = {
  holiday: 'bg-[#CC1F1F]/10 text-[#CC1F1F]',
  absence: 'bg-amber-50 text-amber-900',
  remote: 'bg-sky-50 text-sky-900',
  event: 'bg-[#F5F5F5] text-gray-800',
  // Meetings with clients have a colour of their own (Paweł 30.12.2026), none of the labels' colours of events.
  meeting: 'bg-violet-50 text-violet-900 border-l-4 border-violet-500 hover:bg-violet-100/70',
};

/** Events and meetings with clients open their details. */
const opens = (item: CalendarItem) => item.kind === 'event' || item.kind === 'meeting';

function Entry({ item, label, day, onOpen, peek }: {
  item: CalendarItem;
  label?: CalendarLabel;
  day: string;
  onOpen: (item: CalendarItem) => void;
  peek: ReturnType<typeof useEventPeek>['bind'];
}) {
  const body = (
    <>
      {opens(item) && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
          {when(item, day)}
          {item.meeting?.heldAt && <Check size={12} className="shrink-0 text-green-700" aria-label="It took place" />}
          {label && (
            <span className="inline-flex min-w-0 items-center gap-1 truncate" style={{ color: LABEL_COLORS[label.color].hex }}>
              · {label.name}
            </span>
          )}
        </p>
      )}
      {item.kind === 'meeting' && <p className="text-xs font-medium text-violet-800">Client meeting</p>}
      <p className="font-medium break-words">
        {item.title}
        {item.recurring && <Repeat size={12} className="ml-1 inline align-[-1px] text-gray-400" aria-label="Repeats" />}
      </p>
      {item.detail && <p className="text-xs opacity-80">{item.detail}</p>}
    </>
  );
  return (
    <li
      className={`rounded-lg px-2.5 py-1.5 text-sm ${STYLE[item.kind]} ${item.kind === 'event' ? 'hover:bg-gray-200/60' : ''} ${label ? 'border-l-4' : ''}`}
      style={label ? { borderLeftColor: LABEL_COLORS[label.color].hex } : undefined}
      data-kind={item.kind}
    >
      {opens(item) ? (
        // A click on the event opens its details (1.12.2026); the place link and the buttons stay outside it.
        <button
          type="button"
          {...peek(item)}
          onClick={() => onOpen(item)}
          aria-haspopup="dialog"
          aria-label={`Details of ${item.title}`}
          className="block w-full rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
        >
          {body}
        </button>
      ) : (
        body
      )}
      {/* Edit and Delete are in the event's details (9.12.2026: the widget keeps only "Add event"). */}
      {item.location && (
        <a
          href={mapsLink(item.location)}
          target="_blank"
          rel="noreferrer"
          title={`${item.location} (open in Google Maps)`}
          className="flex min-w-0 items-center gap-1 overflow-hidden text-xs text-gray-500 hover:link"
        >
          <MapPin size={12} className="shrink-0" />
          <span className="min-w-0 truncate">{item.location}</span>
        </a>
      )}
    </li>
  );
}

const NOTE: Record<'off' | 'error', string> = {
  off: 'The company Google Calendar is not connected here.',
  error: 'The company Google Calendar did not answer. Try again later.',
};

/**
 * Seven days from today: public holidays, who is away (people with Leave; the type only for "Full calendar" and those
 * who see it in Leave) and the events of the company's Google Calendar (every event for "Full calendar", the others
 * only those marked "Visible to everyone", 9.12.2026). "Add calendar events" adds an event and changes the ones added
 * here (30.11.2026); events may have a label with a colour (9.12.2026). The month, the labels and the rest are in the
 * Calendar module (/calendar, 9.12.2026): the widget keeps only "Add event".
 */
export function CalendarWidget({ className }: { className?: string }) {
  const today = dayOf(new Date());
  const [from, setFrom] = useState(today);
  const { data, error, loading, reload } = useWidget<CalendarWeek>('calendar', from, 'from');
  const { add, addMeeting, open, labelOf, peek, dialogs } = useEventDialogs({ day: from, labels: data?.labels ?? [], people: data?.people, reload });
  const days = data ? calendarDays(data.from, data.items) : [];
  const empty = days.every((d) => d.items.length === 0);
  return (
    <Widget id="calendar" title="Calendar" icon={CalendarDays} className={className} action={
        <div className="flex flex-wrap items-center justify-end gap-1">
          {data?.canAddMeeting && (
            <button
              type="button"
              onClick={addMeeting}
              className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 sm:h-8 pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
            >
              <Handshake size={16} className="text-violet-700" /> Add client meeting
            </button>
          )}
          {data?.canAdd && (
            <button
              type="button"
              onClick={add}
              className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 sm:h-8 pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
            >
              <CalendarPlus size={16} /> Add event
            </button>
          )}
          <WeekSwitch from={from} today={today} onChange={setFrom} />
          <Link
            to="/calendar"
            aria-label="Open the calendar"
            title="Open the calendar"
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-[#CC1F1F] sm:h-8 sm:w-8 pointer-coarse:h-11 pointer-coarse:w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
          >
            <ArrowRight size={16} />
          </Link>
        </div>
      }>
      {loading ? (
        <WidgetState kind="loading" />
      ) : error || !data ? (
        <WidgetState kind="error">{error ?? 'No data.'}</WidgetState>
      ) : (
        <>
          {empty ? (
            <WidgetState kind="empty">Nothing in the calendar these days.</WidgetState>
          ) : (
            // Seven columns where the widget itself is wide enough (it may stand beside another one, shared/homeLayout.ts).
            <div className="@container"><ol className="grid grid-cols-1 gap-3 @3xl:grid-cols-7">
              {days.map(({ day, items }) => (
                <li key={day} className={`min-w-0 ${items.length ? '' : 'hidden @3xl:block'}`} aria-label={`${WEEKDAY.format(utc(day))} ${DAY.format(utc(day))}`}>
                  <p className={`mb-1.5 text-xs font-semibold uppercase tracking-wider ${day === today ? 'text-[#CC1F1F]' : 'text-gray-500'}`}>
                    {day === today ? 'Today' : WEEKDAY.format(utc(day))} · {DAY.format(utc(day))}
                  </p>
                  {items.length ? (
                    <ul className="space-y-1.5">
                      {items.map((item) => (
                        <Entry key={item.id} item={item} label={labelOf(item)} day={day} onOpen={open} peek={peek} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-gray-500">–</p>
                  )}
                </li>
              ))}
            </ol></div>
          )}
          {(data.google === 'off' || data.google === 'error') && <p className="mt-3 text-xs text-gray-500">{NOTE[data.google]}</p>}
          {dialogs}
        </>
      )}
    </Widget>
  );
}
