import { useState, type ReactNode } from 'react';
import type { CalendarItem, CalendarLabel, CalendarPerson, GuestResponse } from '../../../shared/dashboard';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { AddEventDialog } from './AddEventDialog';
import { EventDetails } from './EventDetails';
import { useEventPeek } from './EventPeek';
import { useMeetingDialogs } from './useMeetingDialogs';
import { deleteEvent, eventToEdit, respondToEvent, type EventToEdit } from './calendarApi';

/**
 * The windows of the company calendar, shared by the home page widget and the Calendar module (9.12.2026): "Add event",
 * the details of an event (a click on it) and, for its author and administrators, Edit and Delete there; a card with the
 * details when the mouse rests on an event (`peek`, 10.12.2026).
 */
export function useEventDialogs({ day, labels, people = [], reload }: { day: string; labels: CalendarLabel[]; people?: CalendarPerson[]; reload: () => void }): {
  add: () => void;
  /** "Add client meeting" (30.12.2026). */
  addMeeting: () => void;
  open: (item: CalendarItem) => void;
  labelOf: (item: CalendarItem) => CalendarLabel | undefined;
  /** Props for the button of an event: the card on hover (EventPeek). */
  peek: ReturnType<typeof useEventPeek>['bind'];
  dialogs: ReactNode;
} {
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<EventToEdit | null>(null);
  const [opened, setOpened] = useState<CalendarItem | null>(null);
  const labelOf = (item: CalendarItem) => (item.label ? labels.find((l) => l.id === item.label) : undefined);
  const { bind, hide, peek } = useEventPeek(labelOf);
  const meetings = useMeetingDialogs({ day, reload });
  const open = (item: CalendarItem) => {
    hide();
    if (item.meeting) meetings.open(item.meeting);
    else setOpened(item);
  };
  const edit = async (item: CalendarItem) => {
    setOpened(null);
    try {
      setEditing(await eventToEdit(item.id));
    } catch (err) {
      toast.error('Could not open the event', (err as Error).message);
    }
  };
  const remove = async (item: CalendarItem) => {
    const effect = item.recurring ? 'It repeats: all its repeats disappear' : 'It disappears';
    setOpened(null);
    if (!(await askConfirm(`Delete “${item.title}”?\n\n${effect} from the company Google Calendar too.`))) return;
    try {
      await deleteEvent(item.id);
      toast.success('Event deleted');
      reload();
    } catch (err) {
      toast.error('Could not delete the event', (err as Error).message);
    }
  };
  const respond = async (item: CalendarItem, response: Exclude<GuestResponse, 'pending'>) => {
    try {
      const { guests } = await respondToEvent(item.id, response);
      // The details stay open with the new answer; the calendar reloads behind them.
      setOpened((o) => (o && o.id === item.id ? { ...o, myResponse: response, guests } : o));
      reload();
      toast.success(response === 'going' ? 'You are going' : 'You are not going');
    } catch (err) {
      toast.error('Could not save your answer', (err as Error).message);
    }
  };
  const dialogs = (
    <>
      {peek}
      {meetings.dialogs}
      {adding && <AddEventDialog day={day} labels={labels} people={people} onClose={() => setAdding(false)} onAdded={reload} />}
      {opened && <EventDetails item={opened} label={labelOf(opened)} onClose={() => setOpened(null)} onEdit={(i) => void edit(i)} onDelete={(i) => void remove(i)} onRespond={respond} />}
      {editing && <AddEventDialog day={day} edit={editing} labels={labels} people={people} onClose={() => setEditing(null)} onAdded={reload} />}
    </>
  );
  return {
    add: () => {
      hide();
      setAdding(true);
    },
    addMeeting: () => {
      hide();
      meetings.add();
    },
    open,
    labelOf,
    peek: bind,
    dialogs,
  };
}
