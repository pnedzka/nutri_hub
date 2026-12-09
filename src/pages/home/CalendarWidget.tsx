import { useState } from 'react';
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, MapPin, Pencil, Repeat, Tags, Trash2 } from 'lucide-react';
import { CALENDAR_DAYS, LABEL_COLORS, calendarDays, dayOf, mapsLink, shiftDay, type CalendarItem, type CalendarLabel, type CalendarWeek } from '../../../shared/dashboard';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { AddEventDialog } from './AddEventDialog';
import { EventDetails } from './EventDetails';
import { LabelsDialog } from './LabelsDialog';
import { deleteEvent, eventToEdit, type EventToEdit } from './calendarApi';
import { useWidget } from './useWidget';
import { Widget, WidgetState } from './Widget';

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

const ARROW =
  'inline-flex h-11 w-11 sm:h-8 sm:w-8 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';

/** ‹ 24 Nov – 30 Nov › and "Today" when another week is shown. */
function WeekSwitch({ from, today, onChange }: { from: string; today: string; onChange: (from: string) => void }) {
  return (
    <div className="flex items-center gap-1">
      {from !== today && (
        <button
          type="button"
          onClick={() => onChange(today)}
          className="mr-1 inline-flex h-11 items-center rounded-lg px-3 text-sm font-medium text-[#CC1F1F] hover:bg-[#CC1F1F]/5 sm:h-8 pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
        >
          Today
        </button>
      )}
      <button type="button" className={ARROW} onClick={() => onChange(shiftDay(from, -CALENDAR_DAYS))} aria-label="Previous week">
        <ChevronLeft size={16} />
      </button>
      <span className="min-w-[8.5rem] text-center text-sm font-medium text-gray-700" aria-live="polite">
        {DAY.format(utc(from))} – {DAY.format(utc(shiftDay(from, CALENDAR_DAYS - 1)))}
      </span>
      <button type="button" className={ARROW} onClick={() => onChange(shiftDay(from, CALENDAR_DAYS))} aria-label="Next week">
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

function when(item: CalendarItem, day: string): string {
  if (item.allDay) return 'All day';
  const start = new Date(item.start);
  const end = new Date(item.end);
  // An event that started on an earlier day or ends on a later one shows its time on that day only.
  const from = dayOf(start) === day ? TIME.format(start) : '00:00';
  const to = dayOf(end) === day ? TIME.format(end) : '24:00';
  return `${from}–${to}`;
}

const STYLE: Record<CalendarItem['kind'], string> = {
  holiday: 'bg-[#CC1F1F]/10 text-[#CC1F1F]',
  absence: 'bg-amber-50 text-amber-900',
  event: 'bg-[#F5F5F5] text-gray-800',
};

const ACTION =
  'inline-flex h-11 w-11 sm:h-7 sm:w-7 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-md text-gray-400 hover:bg-white hover:text-[#CC1F1F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';

function Entry({ item, label, day, onOpen, onDelete, onEdit }: {
  item: CalendarItem;
  label?: CalendarLabel;
  day: string;
  onOpen: (item: CalendarItem) => void;
  onDelete: (item: CalendarItem) => void;
  onEdit: (item: CalendarItem) => void;
}) {
  const body = (
    <>
      {item.kind === 'event' && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
          {when(item, day)}
          {label && (
            <span className="inline-flex min-w-0 items-center gap-1 truncate" style={{ color: LABEL_COLORS[label.color].hex }}>
              · {label.name}
            </span>
          )}
        </p>
      )}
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
      {item.kind === 'event' ? (
        // A click on the event opens its details (1.12.2026); the place link and the buttons stay outside it.
        <button
          type="button"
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
      {/* Place and the author's buttons share a row under the title (6.12.2026): on a tablet the buttons
          used to sit over the time and squeeze the title in narrow day columns. */}
      {(item.location || item.canDelete) && (
        // A grid, not flex: Safari on the iPhone did not shrink the place in a flex row, so the buttons
        // stuck out of the card and pushed the page sideways (6.12.2026).
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
          {item.location && (
            <a
              href={mapsLink(item.location)}
              target="_blank"
              rel="noreferrer"
              title={`${item.location} (open in Google Maps)`}
              className="flex min-w-0 items-center gap-1 overflow-hidden text-xs text-gray-500 hover:text-[#CC1F1F] hover:underline"
            >
              <MapPin size={12} className="shrink-0" />
              <span className="min-w-0 truncate">{item.location}</span>
            </a>
          )}
          {item.canDelete && (
            <div className="col-start-2 -mb-1 -mr-1.5 flex" data-testid="event-actions">
              <button type="button" onClick={() => onEdit(item)} aria-label={`Edit ${item.title}`} className={ACTION}>
                <Pencil size={14} />
              </button>
              <button type="button" onClick={() => onDelete(item)} aria-label={`Delete ${item.title}`} className={ACTION}>
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>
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
 * here (30.11.2026); events may have a label with a colour, whose list "Manage calendar labels" keeps (9.12.2026).
 */
export function CalendarWidget({ className }: { className?: string }) {
  const today = dayOf(new Date());
  const [from, setFrom] = useState(today);
  const { data, error, loading, reload } = useWidget<CalendarWeek>('calendar', from, 'from');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<EventToEdit | null>(null);
  const [open, setOpen] = useState<CalendarItem | null>(null);
  const [managing, setManaging] = useState(false);
  const labels = data?.labels ?? [];
  const labelOf = (item: CalendarItem) => (item.label ? labels.find((l) => l.id === item.label) : undefined);
  const edit = async (item: CalendarItem) => {
    setOpen(null);
    try {
      setEditing(await eventToEdit(item.id));
    } catch (err) {
      toast.error('Could not open the event', (err as Error).message);
    }
  };
  const toast = useToast();
  const remove = async (item: CalendarItem) => {
    const effect = item.recurring ? 'It repeats: all its repeats disappear' : 'It disappears';
    setOpen(null);
    if (!(await askConfirm(`Delete “${item.title}”?\n\n${effect} from the company Google Calendar too.`))) return;
    try {
      await deleteEvent(item.id);
      toast.success('Event deleted');
      reload();
    } catch (err) {
      toast.error('Could not delete the event', (err as Error).message);
    }
  };
  const days = data ? calendarDays(data.from, data.items) : [];
  const empty = days.every((d) => d.items.length === 0);
  return (
    <Widget id="calendar" title="Calendar" icon={CalendarDays} className={className} action={
        <div className="flex flex-wrap items-center justify-end gap-1">
          {data?.canManageLabels && (
            <button
              type="button"
              onClick={() => setManaging(true)}
              className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-gray-600 hover:bg-gray-100 sm:h-8 pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
            >
              <Tags size={16} /> Labels
            </button>
          )}
          {data?.canAdd && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-[#CC1F1F] hover:bg-[#CC1F1F]/5 sm:h-8 pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
            >
              <CalendarPlus size={16} /> Add event
            </button>
          )}
          <WeekSwitch from={from} today={today} onChange={setFrom} />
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
            <ol className="grid grid-cols-1 gap-3 lg:grid-cols-7">
              {days.map(({ day, items }) => (
                <li key={day} className={`min-w-0 ${items.length ? '' : 'hidden lg:block'}`} aria-label={`${WEEKDAY.format(utc(day))} ${DAY.format(utc(day))}`}>
                  <p className={`mb-1.5 text-xs font-semibold uppercase tracking-wider ${day === today ? 'text-[#CC1F1F]' : 'text-gray-500'}`}>
                    {day === today ? 'Today' : WEEKDAY.format(utc(day))} · {DAY.format(utc(day))}
                  </p>
                  {items.length ? (
                    <ul className="space-y-1.5">
                      {items.map((item) => (
                        <Entry key={item.id} item={item} label={labelOf(item)} day={day} onOpen={setOpen} onDelete={(i) => void remove(i)} onEdit={(i) => void edit(i)} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-gray-500">–</p>
                  )}
                </li>
              ))}
            </ol>
          )}
          {(data.google === 'off' || data.google === 'error') && <p className="mt-3 text-xs text-gray-500">{NOTE[data.google]}</p>}
          {adding && <AddEventDialog day={from} labels={labels} onClose={() => setAdding(false)} onAdded={reload} />}
          {managing && <LabelsDialog labels={labels} onClose={() => setManaging(false)} onChanged={reload} />}
          {open && <EventDetails item={open} label={labelOf(open)} onClose={() => setOpen(null)} onEdit={(i) => void edit(i)} onDelete={(i) => void remove(i)} />}
          {editing && <AddEventDialog day={from} edit={editing} labels={labels} onClose={() => setEditing(null)} onAdded={reload} />}
        </>
      )}
    </Widget>
  );
}
