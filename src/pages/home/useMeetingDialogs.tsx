import { useState, type ReactNode } from 'react';
import type { ClientMeeting } from '../../../shared/clientMeetings';
import { useAuth } from '../../lib/auth';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { deleteMeeting, leaveMeeting, markMeeting } from './calendarApi';
import { MeetingDetails } from './MeetingDetails';
import { MeetingDialog } from './MeetingDialog';

/** The windows of meetings with clients (30.12.2026), shared by the calendar (widget and module) and My results. */
export function useMeetingDialogs({ day, reload }: { day: string; reload: () => void }): {
  add: () => void;
  open: (meeting: ClientMeeting) => void;
  /** Ticks "It took place" or takes it back. */
  mark: (meeting: ClientMeeting, held: boolean) => Promise<void>;
  /** The id of the meeting being saved. */
  busy: string | null;
  dialogs: ReactNode;
} {
  const toast = useToast();
  const user = useAuth((s) => s.user);
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState<ClientMeeting | null>(null);
  const [editing, setEditing] = useState<ClientMeeting | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const mark = async (m: ClientMeeting, held: boolean) => {
    setBusy(m.id);
    try {
      const { meeting } = await markMeeting(m.id, held);
      setOpened((o) => (o?.id === m.id ? meeting : o));
      toast.success(held ? 'Marked: it took place' : 'The mark is off', held ? undefined : 'This meeting does not count now.');
      reload();
    } catch (err) {
      toast.error('Could not save', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const end = async (question: string, action: () => Promise<unknown>, done: string) => {
    setOpened(null);
    if (!(await askConfirm(question))) return;
    try {
      await action();
      toast.success(done);
      reload();
    } catch (err) {
      toast.error('Could not save', (err as Error).message);
    }
  };
  const others = (m: ClientMeeting) => m.traders.filter((t) => t.id !== user?.id).map((t) => t.name).join(', ');

  const dialogs = user && (
    <>
      {adding && <MeetingDialog day={day} onClose={() => setAdding(false)} onSaved={reload} />}
      {editing && <MeetingDialog day={day} edit={editing} onClose={() => setEditing(null)} onSaved={reload} />}
      {opened && (
        <MeetingDetails
          meeting={opened}
          me={{ id: user.id, role: user.role }}
          busy={busy === opened.id}
          onClose={() => setOpened(null)}
          onHeld={(held) => void mark(opened, held)}
          onEdit={() => {
            setEditing(opened);
            setOpened(null);
          }}
          onDelete={() => void end(`Delete the meeting with “${opened.client}”?${others(opened) ? `\n\nIt disappears for ${others(opened)} too. They are told.` : ''}`, () => deleteMeeting(opened.id), 'Meeting deleted')}
          onLeave={() => void end(`Take yourself off the meeting with “${opened.client}”?\n\nIt will not count for you. The person who added it is told.`, () => leaveMeeting(opened.id), 'You are off this meeting')}
        />
      )}
    </>
  );
  return { add: () => setAdding(true), open: setOpened, mark, busy, dialogs };
}
