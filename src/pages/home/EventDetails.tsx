import { CalendarDays, Eye, MapPin, Pencil, Repeat, Tag, Trash2, UserRound } from 'lucide-react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { LABEL_COLORS, mapsLink, shiftDay, type CalendarItem, type CalendarLabel } from '../../../shared/dashboard';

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

/**
 * The details of an event in the calendar widget (a click on it, 1.12.2026): when, repeats, place, description and
 * who added it. Its author and administrators also get Edit and Delete here, as beside the event.
 */
export function EventDetails({ item, label, onClose, onEdit, onDelete }: {
  item: CalendarItem;
  /** Its label (9.12.2026), if it has one that still exists. */
  label?: CalendarLabel | null;
  onClose: () => void;
  onEdit: (item: CalendarItem) => void;
  onDelete: (item: CalendarItem) => void;
}) {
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
        {item.addedBy && (
          <div className="flex gap-2.5">
            <dt className="pt-0.5 text-gray-400"><UserRound size={16} aria-label="Added by" /></dt>
            <dd className="text-gray-800">Added by {item.addedBy}</dd>
          </div>
        )}
      </dl>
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
