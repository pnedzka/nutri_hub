import { CalendarDays, Handshake, MapPin, Repeat, UserRound, Users } from 'lucide-react';
import { LABEL_COLORS, type CalendarItem, type CalendarLabel } from '../../../shared/dashboard';
import { ANSWER, eventWhen } from './calendarFormat';

/** The card itself: what the details window shows, shortened (10.12.2026, owner's request). */
export function EventPeekCard({ item, label }: { item: CalendarItem; label?: CalendarLabel }) {
  const guests = item.guests ?? [];
  const count = (r: keyof typeof ANSWER) => guests.filter((g) => g.response === r).length;
  const summary = [
    count('going') && `${count('going')} going`,
    count('not_going') && `${count('not_going')} not going`,
    count('pending') && `${count('pending')} no answer yet`,
  ].filter(Boolean).join(' · ');
  const shown = guests.slice(0, 6);
  return (
    <>
      <p className="font-semibold text-gray-900 [overflow-wrap:anywhere]">{item.title}</p>
      {label && (
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-gray-600">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: LABEL_COLORS[label.color].hex }} aria-hidden="true" />
          {label.name}
        </p>
      )}
      <dl className="mt-2 space-y-1.5 text-xs text-gray-700">
        <div className="flex gap-2">
          <dt className="pt-px text-gray-400"><CalendarDays size={13} aria-label="When" /></dt>
          <dd>
            {eventWhen(item)}
            {item.recurring && (
              <span className="ml-1 inline-flex items-center gap-0.5 text-gray-500">
                · <Repeat size={11} /> Repeats
              </span>
            )}
          </dd>
        </div>
        {item.location && (
          <div className="flex gap-2">
            <dt className="pt-px text-gray-400"><MapPin size={13} aria-label="Place" /></dt>
            <dd className="min-w-0 [overflow-wrap:anywhere]">{item.location}</dd>
          </div>
        )}
        {item.meeting && (
          <>
            <div className="flex gap-2">
              <dt className="pt-px text-gray-400"><Handshake size={13} aria-label="On the client's side" /></dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">{item.meeting.clientPeople}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="pt-px text-gray-400"><Users size={13} aria-label="From us" /></dt>
              <dd className="min-w-0">{item.meeting.traders.map((t) => t.name).join(', ')}</dd>
            </div>
          </>
        )}
        {guests.length > 0 && (
          <div className="flex gap-2">
            <dt className="pt-px text-gray-400"><Users size={13} aria-label="Invited" /></dt>
            <dd className="min-w-0 flex-1">
              <p className="text-gray-500">{summary}</p>
              <ul className="mt-0.5 space-y-0.5">
                {shown.map((g) => {
                  const a = ANSWER[g.response];
                  return (
                    <li key={g.id} className="flex items-center gap-1">
                      <a.icon size={12} className={`shrink-0 ${a.className}`} aria-label={a.text} />
                      <span className="truncate">{g.name}</span>
                    </li>
                  );
                })}
                {guests.length > shown.length && <li className="text-gray-500">and {guests.length - shown.length} more</li>}
              </ul>
            </dd>
          </div>
        )}
        {item.addedBy && (
          <div className="flex gap-2">
            <dt className="pt-px text-gray-400"><UserRound size={13} aria-label="Added by" /></dt>
            <dd>Added by {item.addedBy}</dd>
          </div>
        )}
      </dl>
      {item.description && (
        <p className="mt-2 line-clamp-4 whitespace-pre-line border-t border-gray-100 pt-2 text-xs text-gray-600 [overflow-wrap:anywhere]">{item.description}</p>
      )}
      <p className="mt-2 text-xs text-gray-500">Click for details</p>
    </>
  );
}
