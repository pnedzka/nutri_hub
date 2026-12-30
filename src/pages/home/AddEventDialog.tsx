import { useState, type FormEvent } from 'react';
import { CalendarPlus, Save } from 'lucide-react';
import { chipClass } from '../../lib/chip';
import { EVENT_LIMITS, LABEL_COLORS, REPEATS, type CalendarLabel, type CalendarPerson, type NewCalendarEvent, type Repeat } from '../../../shared/dashboard';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { Clashes } from '../../components/Clashes';
import { useClashes } from '../../lib/useClashes';
import { useToast } from '../../lib/toast';
import { addEvent, checkEvent, updateEvent, type EventToEdit } from './calendarApi';
import { GuestPicker } from './GuestPicker';
import { PlaceInput } from './PlaceInput';
import { ErrorNote } from '../../components/States';

/**
 * "Add event": a new event straight in the company's Google Calendar (decision of 30.11.2026). With `edit`, "Edit
 * event" changes one added in the hub (the whole series of a repeating one).
 */
export function AddEventDialog({ day, edit, labels = [], people = [], onClose, onAdded }: { day: string; edit?: EventToEdit; labels?: CalendarLabel[]; people?: CalendarPerson[]; onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<Required<NewCalendarEvent>>(() => {
    if (!edit) return { title: '', date: day, endDate: day, allDay: false, startTime: '09:00', endTime: '10:00', location: '', description: '', repeat: 'none', repeatUntil: '', everyone: false, label: '', guests: [] };
    const values: Required<NewCalendarEvent> & { repeatsOther?: boolean } = { ...edit.form };
    delete values.repeatsOther;
    return values;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof NewCalendarEvent>(key: K, value: NewCalendarEvent[K]) =>
    setForm((f) => ({ ...f, [key]: value, ...(key === 'date' && f.endDate < String(value) ? { endDate: String(value) } : {}) }));

  const body: NewCalendarEvent = form.allDay
    ? { title: form.title, date: form.date, endDate: form.endDate, allDay: true, location: form.location, description: form.description, repeat: form.repeat, repeatUntil: form.repeatUntil, everyone: form.everyone, label: form.label, guests: form.guests }
    : form;
  // What the author and the invited people already have then (Paweł 30.12.2026): a warning, "Add anyway".
  const ready = Boolean(form.date) && form.endDate >= form.date && (form.allDay || Boolean(form.startTime && form.endTime && (form.endDate > form.date || form.endTime > form.startTime))) && !(form.repeat !== 'none' && form.endDate !== form.date);
  const { check, checking } = useClashes(ready ? JSON.stringify([form.date, form.endDate, form.allDay, form.startTime, form.endTime, form.guests, Boolean(form.location.trim())]) : null, () => checkEvent({ ...body, title: form.title.trim() || 'Event', description: '', label: '' }, edit?.id));
  const clashes = !checking && Boolean(check?.conflicts.length);

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (edit) {
        await updateEvent(edit.id, body);
        toast.success('Event saved', 'The company Google Calendar has the changes.');
      } else {
        await addEvent(body);
        toast.success('Event added', 'It is in the company Google Calendar.');
      }
      onAdded();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={edit ? 'Edit the event' : 'Add an event to the company calendar'}
      onClose={() => !saving && onClose()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="add-event" isLoading={saving} disabled={checking}>
            {edit ? <><Save size={16} /> {clashes ? 'Save anyway' : 'Save changes'}</> : <><CalendarPlus size={16} /> {clashes ? 'Add anyway' : 'Add event'}</>}
          </Button>
        </>
      }
    >
      <form id="add-event" onSubmit={(e) => void save(e)} className="space-y-4">
        <Input id="event-title" label="Title" data-autofocus required maxLength={EVENT_LIMITS.title} value={form.title} onChange={(e) => set('title', e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <Input id="event-date" label="Day" type="date" required value={form.date} onChange={(e) => set('date', e.target.value)} />
          <Input id="event-end-date" label="Last day" type="date" min={form.date} value={form.endDate} onChange={(e) => set('endDate', e.target.value)} />
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={form.allDay} onChange={(e) => set('allDay', e.target.checked)} />
          All day
        </label>
        {!form.allDay && (
          <div className="grid grid-cols-2 gap-3">
            <Input id="event-start" label="From" type="time" required value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
            <Input id="event-end" label="To" type="time" required value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Select id="event-repeat" label="Repeats" value={form.repeat} onChange={(e) => set('repeat', e.target.value as Repeat)}>
            {(Object.keys(REPEATS) as Repeat[]).map((r) => (
              <option key={r} value={r}>{REPEATS[r]}</option>
            ))}
          </Select>
          {form.repeat !== 'none' && (
            <Input id="event-repeat-until" label="Until (optional)" type="date" min={form.date} value={form.repeatUntil} onChange={(e) => set('repeatUntil', e.target.value)} />
          )}
        </div>
        {form.repeat !== 'none' && form.endDate !== form.date && <p className="text-xs text-amber-700">A repeating event has to start and end on the same day.</p>}
        <PlaceInput id="event-location" label="Place (optional)" maxLength={EVENT_LIMITS.location} value={form.location} onChange={(value) => set('location', value)} />
        <Textarea id="event-description" label="Description (optional)" rows={3} maxLength={EVENT_LIMITS.description} value={form.description} onChange={(e) => set('description', e.target.value)} />
        {(labels.length > 0 || form.label) && (
          <fieldset>
            <legend className="mb-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wider">Label (optional)</legend>
            <div className="flex flex-wrap gap-1.5">
              {[{ id: '', name: 'None', color: null }, ...labels].map((l) => (
                <label
                  key={l.id || 'none'}
                  className={`${chipClass(form.label === l.id)} cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#CC1F1F]`}
                >
                  <input type="radio" name="event-label" className="sr-only" checked={form.label === l.id} onChange={() => set('label', l.id)} />
                  {l.color && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: LABEL_COLORS[l.color].hex }} aria-hidden="true" />}
                  {l.name}
                </label>
              ))}
            </div>
            {form.label && !labels.some((l) => l.id === form.label) && <p className="mt-1 text-xs text-amber-700">Its label was deleted. Choose another one or None.</p>}
          </fieldset>
        )}
        <GuestPicker people={people} value={form.guests} onChange={(ids) => set('guests', ids)} />
        <Clashes check={check} checking={checking} ready={ready} withDay={form.endDate !== form.date} note={form.repeat !== 'none' ? 'Of the repeats only the first date is checked.' : undefined} />
        <div className="flex min-h-11 items-start gap-2 text-sm text-gray-700">
          <input id="event-everyone" type="checkbox" aria-describedby="event-everyone-hint" className="mt-0.5 h-4 w-4 shrink-0 accent-[#CC1F1F]" checked={form.everyone} onChange={(e) => set('everyone', e.target.checked)} />
          <span>
            <label htmlFor="event-everyone">Visible to everyone</label>
            <span id="event-everyone-hint" className="block text-xs text-gray-500">Unticked, only people with Full calendar and those invited see it (e.g. a doctor's visit or a board meeting).</span>
          </span>
        </div>
        {edit && form.repeat !== 'none' && <p className="text-xs text-gray-500">The changes apply to every repeat of this event.</p>}
        {edit?.fromGoogle && (
          <p className="text-xs text-gray-500">Made in Google Calendar. Only what you change here is saved; guests, reminders and the rest stay as they are.</p>
        )}
        {edit?.form.repeatsOther && (
          <p className="text-xs text-amber-700">
            {edit.fromGoogle
              ? 'This event repeats in a way set in Google Calendar. It keeps that repeat unless you choose another one above.'
              : 'This event repeats in a way set in Google Calendar. Saving here replaces it with the repeat chosen above.'}
          </p>
        )}
        <p className="text-xs text-gray-500">Everyone who has the company Google Calendar also sees it there.</p>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  );
}
