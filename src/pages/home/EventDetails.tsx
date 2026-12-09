import { useState } from 'react';
import { Calendar, CalendarDays, Check, CircleHelp, Eye, MapPin, Pencil, Repeat, Tag, Trash2, UserRound, Users, X } from 'lucide-react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { LABEL_COLORS, googleCalendarLink, mapsLink, shiftDay, type CalendarItem, type CalendarLabel, type GuestResponse } from '../../../shared/dashboard';

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const LOCAL_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Warsaw' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });

/** "Mon, 1 Dec 2026, 09:00–10:00", "Mon, 1 Dec 2026 – Wed, 3 Dec 2026 · all day" and so on (Polish time). */
function eventWhen(item: Pick<CalendarItem, 'allDay' | 'start' | 'end'>): string {
  if (item.allDay) {
    const last = shiftDay(item.end, -1);
    const first = DAY.format(new Date(`${item.start}T00:00:00Z`));
    return last === item.start ? `${first} · all day` : `${first} – ${DAY.format(new Date(`${last}T00:00:00Z`))} · all day`;
  }
  const start = new Date(item.start);
  const end = new Date(item.end);
  const day = LOCAL_DAY.format(start);
  const endDay = LOCAL_DAY.format(end);
  return day === endDay
    ? `${day}, ${TIME.format(start)}–${TIME.format(end)}`
    : `${day}, ${TIME.format(start)} – ${endDay}, ${TIME.format(end)}`;
}

const ANSWER: Record<GuestResponse, { text: string; icon: typeof Check; className: string }> = {
  going: { text: 'Going', icon: Check, className: 'text-green-700' },
  not_going: { text: 'Not going', icon: X, className: 'text-red-700' },
  pending: { text: 'No answer yet', icon: CircleHelp, className: 'text-gray-400' },
};

/**
 * The details of an event in the calendar widget (a click on it, 1.12.2026): when, repeats, place, description and
 * who added it. Its author and administrators also get Edit and Delete here, as beside the event.
 */
export function EventDetails({ item, label, onClose, onEdit, onDelete, onRespond }: {
  item: CalendarItem;
  /** Its label (9.12.2026), if it has one that still exists. */
  label?: CalendarLabel | null;
  onClose: () => void;
  onEdit: (item: CalendarItem) => void;
  onDelete: (item: CalendarItem) => void;
  /** An invited person answers (9.12.2026). */
  onRespond?: (item: CalendarItem, response: Exclude<GuestResponse, 'pending'>) => Promise<void>;
}) {
  const [answering, setAnswering] = useState<GuestResponse | null>(null);
  const answer = async (response: Exclude<GuestResponse, 'pending'>) => {
    setAnswering(response);
    try {
      await onRespond?.(item, response);
    } finally {
      setAnswering(null);
    }
  };
  return (
    <Dialog
      title={item.title}
      onClose={onClose}
      footer={
        <>
          {item.canDelete && (
            <>
              <Button variant="secondary" onClick={() => onDelete(item)}>
                <Trash2 size={16} /> Delete
              </Button>
              <Button variant="secondary" onClick={() => onEdit(item)}>
                <Pencil size={16} /> Edit
              </Button>
            </>
          )}
          <Button data-autofocus onClick={onClose}>Close</Button>
        </>
      }
    >
      <dl className="space-y-3">
        <div className="flex gap-2.5">
          <dt className="pt-0.5 text-gray-400"><CalendarDays size={16} aria-label="When" /></dt>
          <dd className="text-gray-800">
            {eventWhen(item)}
            {item.recurring && (
              <span className="mt-0.5 flex items-center gap-1 text-xs text-gray-500">
                <Repeat size={12} /> Repeats
              </span>
            )}
          </dd>
        </div>
        {item.location && (
          <div className="flex gap-2.5">
            <dt className="pt-0.5 text-gray-400"><MapPin size={16} aria-label="Place" /></dt>
            <dd className="min-w-0">
              <a href={mapsLink(item.location)} target="_blank" rel="noreferrer" className="text-[#CC1F1F] hover:underline [overflow-wrap:anywhere]">
                {item.location}
              </a>
            </dd>
          </div>
        )}
        {label && (
          <div className="flex gap-2.5">
            <dt className="pt-0.5 text-gray-400"><Tag size={16} aria-label="Label" /></dt>
            <dd className="flex items-center gap-1.5 text-gray-800">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: LABEL_COLORS[label.color].hex }} aria-hidden="true" />
              {label.name}
            </dd>
          </div>
        )}
        {item.kind === 'event' && (
          <div className="flex gap-2.5">
            <dt className="pt-0.5 text-gray-400"><Eye size={16} aria-label="Who sees it" /></dt>
            <dd className="text-gray-800">{item.everyone ? 'Visible to everyone' : 'Full calendar only'}</dd>
          </div>
        )}
        {item.guests && item.guests.length > 0 && (
          <div className="flex gap-2.5">
            <dt className="pt-0.5 text-gray-400"><Users size={16} aria-label="Invited" /></dt>
            <dd className="min-w-0 flex-1">
              <ul className="space-y-1" aria-label="Invited people">
                {item.guests.map((g) => {
                  const a = ANSWER[g.response];
                  return (
                    <li key={g.id} className="flex items-center gap-1.5 text-gray-800">
                      <a.icon size={14} className={a.className} aria-label={a.text} />
                      <span>{g.name}</span>
                      {g.response !== 'pending' && <span className="text-xs text-gray-500">· {a.text}</span>}
                    </li>
                  );
                })}
              </ul>
            </dd>
          </div>
        )}
        {item.addedBy && (
          <div className="flex gap-2.5">
            <dt className="pt-0.5 text-gray-400"><UserRound size={16} aria-label="Added by" /></dt>
            <dd className="text-gray-800">Added by {item.addedBy}</dd>
          </div>
        )}
      </dl>
      {item.myResponse && (
        <div className="mt-4 rounded-lg bg-[#F5F5F5] p-3" role="group" aria-label="Your answer">
          <p className="text-sm font-medium text-gray-800">
            {item.myResponse === 'pending' ? 'You are invited. Are you going?' : `Your answer: ${ANSWER[item.myResponse].text}`}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" className="min-h-11 sm:min-h-9" variant={item.myResponse === 'going' ? 'primary' : 'secondary'} aria-pressed={item.myResponse === 'going'} isLoading={answering === 'going'} disabled={answering !== null} onClick={() => void answer('going')}>
              <Check size={14} /> Going
            </Button>
            <Button size="sm" className="min-h-11 sm:min-h-9" variant={item.myResponse === 'not_going' ? 'primary' : 'secondary'} aria-pressed={item.myResponse === 'not_going'} isLoading={answering === 'not_going'} disabled={answering !== null} onClick={() => void answer('not_going')}>
              <X size={14} /> Not going
            </Button>
            <a
              href={googleCalendarLink(item)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 px-1 text-sm text-[#CC1F1F] hover:underline sm:min-h-9"
            >
              <Calendar size={14} /> Add to my Google Calendar
            </a>
          </div>
        </div>
      )}
      {item.description ? (
        <p className="mt-4 max-h-64 overflow-y-auto whitespace-pre-line border-t border-gray-100 pt-4 text-gray-700 [overflow-wrap:anywhere]">
          {item.description}
        </p>
      ) : (
        <p className="mt-4 border-t border-gray-100 pt-4 text-gray-500">No description.</p>
      )}
    </Dialog>
  );
}
