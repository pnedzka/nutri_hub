import { MapPin, Users, Video } from 'lucide-react';
import { meetingRights, type ClientMeeting } from '../../../shared/clientMeetings';
import { Pill } from '../../components/Pill';
import { useNow } from '../../lib/useNow';
import { eventWhen } from './calendarFormat';

/** Meetings with clients with "It took place" beside each (My results: the widget and the page). */
export function MeetingList({ meetings, me, busy, onOpen, onMark }: {
  meetings: ClientMeeting[];
  me: { id: string; role: string };
  busy: string | null;
  /** Missing in the preview of a trader's results: nothing can be changed there. */
  onOpen?: (m: ClientMeeting) => void;
  onMark?: (m: ClientMeeting, held: boolean) => void;
}) {
  const now = useNow();
  return (
    <ul className="divide-y divide-gray-100" aria-label="Meetings with clients">
      {meetings.map((m) => {
        const started = new Date(m.startsAt).getTime() <= now;
        const waits = started && !m.heldAt;
        const colleagues = m.traders.filter((t) => t.id !== me.id).map((t) => t.name);
        const Place = m.mode === 'video' ? Video : MapPin;
        const body = (
          <>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-medium text-gray-900 [overflow-wrap:anywhere]">{m.client}</span>
              {m.addedLater && <Pill tone="muted">Added afterwards</Pill>}
            </span>
            <span className={`block text-xs ${waits ? 'text-amber-800' : 'text-gray-600'}`}>{eventWhen({ allDay: false, start: m.startsAt, end: m.endsAt })}</span>
            <span className="flex min-w-0 items-center gap-1 text-xs text-gray-500">
              <Place size={12} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate">{m.place}</span>
            </span>
            {colleagues.length > 0 && onOpen && (
              <span className="flex items-center gap-1 text-xs text-gray-500">
                <Users size={12} className="shrink-0" aria-hidden="true" /> with {colleagues.join(', ')}
              </span>
            )}
          </>
        );
        return (
          <li key={m.id} className="flex flex-col gap-1 border-l-4 border-l-violet-500 py-2.5 pl-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            {onOpen ? (
              <button type="button" onClick={() => onOpen(m)} aria-haspopup="dialog" aria-label={`Details of the meeting with ${m.client}`} className="min-w-0 flex-1 rounded text-left text-sm hover:text-[#CC1F1F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]">
                {body}
              </button>
            ) : (
              <div className="min-w-0 flex-1 text-sm">{body}</div>
            )}
            {started && onMark && meetingRights(m, me, new Date(now)).hold ? (
              <label className={`flex min-h-11 shrink-0 cursor-pointer items-center gap-2 text-sm ${m.heldAt ? 'text-green-800' : 'font-medium text-gray-900'}`}>
                <input type="checkbox" className="h-5 w-5 accent-[#CC1F1F]" checked={Boolean(m.heldAt)} disabled={busy === m.id} aria-label={`It took place: ${m.client}`} onChange={(e) => onMark(m, e.target.checked)} />
                It took place
              </label>
            ) : (
              <span className="shrink-0 text-xs text-gray-500">{m.heldAt ? 'It took place' : started ? 'Not marked yet' : 'Coming up'}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
