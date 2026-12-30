import type { ReactNode } from 'react';
import { Calendar, CalendarDays, Handshake, MapPin, Pencil, Trash2, UserMinus, Users, Video, type LucideIcon } from 'lucide-react';
import { MEETING_MODE_LABELS, meetingRights, type ClientMeeting } from '../../../shared/clientMeetings';
import { googleCalendarLink, mapsLink } from '../../../shared/dashboard';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { eventWhen } from './calendarFormat';

const Fact = ({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) => (
  <div className="flex gap-2.5">
    <dt className="pt-0.5 text-gray-400"><Icon size={16} aria-label={label} /></dt>
    <dd className="min-w-0 text-gray-800 [overflow-wrap:anywhere]">{children}</dd>
  </div>
);

const isLink = (text: string) => /^https:\/\/\S+$/.test(text);

/** The details of a meeting with a client, with "It took place" for its traders once it has started. */
export function MeetingDetails({ meeting: m, me, busy, onClose, onHeld, onEdit, onDelete, onLeave }: {
  meeting: ClientMeeting;
  me: { id: string; role: string };
  busy: boolean;
  onClose: () => void;
  onHeld: (held: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  onLeave: () => void;
}) {
  const rights = meetingRights(m, me);
  const when = { allDay: false, start: m.startsAt, end: m.endsAt };
  return (
    <Dialog
      title={m.client}
      onClose={onClose}
      footer={
        <>
          {rights.remove && (
            <Button variant="secondary" onClick={onDelete}>
              <Trash2 size={16} /> Delete
            </Button>
          )}
          {rights.leave && (
            <Button variant="secondary" onClick={onLeave}>
              <UserMinus size={16} /> I don’t take part
            </Button>
          )}
          {rights.edit && (
            <Button variant="secondary" onClick={onEdit}>
              <Pencil size={16} /> Edit
            </Button>
          )}
          <Button variant="secondary" data-autofocus onClick={onClose}>Close</Button>
        </>
      }
    >
      <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-900">
        <Handshake size={12} aria-hidden="true" /> Client meeting · {MEETING_MODE_LABELS[m.mode]}
      </p>
      <dl className="space-y-3">
        <Fact icon={CalendarDays} label="When">{eventWhen(when)}</Fact>
        <Fact icon={m.mode === 'video' ? Video : MapPin} label={m.mode === 'video' ? 'Link or app' : 'Place'}>
          {m.mode === 'video' && !isLink(m.place) ? m.place : <a href={m.mode === 'video' ? m.place : mapsLink(m.place)} target="_blank" rel="noreferrer" className="link">{m.place}</a>}
        </Fact>
        <Fact icon={Handshake} label="On the client’s side">{m.clientPeople} <span className="text-gray-500">(client)</span></Fact>
        <Fact icon={Users} label="From us">{m.traders.map((t) => t.name).join(', ')}</Fact>
      </dl>
      {m.note && <p className="mt-4 max-h-64 overflow-y-auto whitespace-pre-line border-t border-gray-100 pt-4 text-gray-700 [overflow-wrap:anywhere]">{m.note}</p>}
      {rights.hold ? (
        <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg bg-[#F5F5F5] px-3 text-sm font-medium text-gray-800">
          <input type="checkbox" className="h-5 w-5 accent-[#CC1F1F]" checked={Boolean(m.heldAt)} disabled={busy} onChange={(e) => onHeld(e.target.checked)} />
          It took place
        </label>
      ) : (
        <p className="mt-4 text-xs text-gray-500">{m.heldAt ? 'It took place.' : 'Its traders mark “It took place” once it has started.'}</p>
      )}
      {!m.heldAt && (
        <a
          href={googleCalendarLink({ title: `Spotkanie: ${m.client}`, ...when, location: m.place, description: `Po stronie klienta: ${m.clientPeople}` })}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm link"
        >
          <Calendar size={14} /> Add to my Google Calendar
        </a>
      )}
    </Dialog>
  );
}
