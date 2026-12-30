import { useEffect, useState, type FormEvent } from 'react';
import { Handshake, Save, Users } from 'lucide-react';
import { MEETING_BACK_DAYS, MEETING_LIMITS, MEETING_MODES, MEETING_MODE_LABELS, meetingForm, type ClientMeeting, type ClientMeetingForm } from '../../../shared/clientMeetings';
import { dayOf, shiftDay, type CalendarPerson } from '../../../shared/dashboard';
import { Button } from '../../components/Button';
import { Clashes } from '../../components/Clashes';
import { Dialog } from '../../components/Dialog';
import { Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { ErrorNote } from '../../components/States';
import { chipClass } from '../../lib/chip';
import { useToast } from '../../lib/toast';
import { useClashes } from '../../lib/useClashes';
import { checkMeeting, meetingSetup, saveMeeting } from './calendarApi';
import { PlaceInput } from './PlaceInput';

const legend = 'mb-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wider';

/**
 * "Add client meeting" (Paweł 30.12.2026): the client, who comes from their side, the day and the place are required.
 * Another trader can be added; a meeting someone has already added, or a trader who is busy then, blocks saving.
 */
export function MeetingDialog({ day, edit, onClose, onSaved }: { day: string; edit?: ClientMeeting; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<ClientMeetingForm>(() => (edit ? meetingForm(edit) : { client: '', clientPeople: '', mode: 'in_person', place: '', date: day, startTime: '10:00', endTime: '11:00', note: '', traders: [] }));
  const [setup, setSetup] = useState<{ people: CalendarPerson[]; clients: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof ClientMeetingForm>(key: K, value: ClientMeetingForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    let live = true;
    meetingSetup().then(
      (s) => live && setSetup(s),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, []);
  // Traders already on the meeting stay on the list, also when they have left Trade since.
  const people = [...(setup?.people ?? []), ...(edit?.traders ?? []).filter((t) => t.id !== edit?.createdBy && !setup?.people.some((p) => p.id === t.id))];

  const today = dayOf(new Date());
  const ready = Boolean(form.client.trim() && form.date && form.startTime && form.endTime && form.endTime > form.startTime);
  const { check, checking } = useClashes(
    ready ? JSON.stringify([form.client.trim(), form.date, form.startTime, form.endTime, form.traders]) : null,
    // The check needs a whole form; what is still empty does not change its answer.
    () => checkMeeting({ ...form, clientPeople: form.clientPeople.trim() || '–', place: form.place.trim() || '–', note: '' }, edit?.id),
  );
  const blocked = !checking && Boolean(check?.blocked);
  const clashes = !checking && Boolean(check?.conflicts.length);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (blocked) return;
    setSaving(true);
    setError(null);
    try {
      await saveMeeting(form, edit?.id);
      toast.success(edit ? 'Meeting saved' : 'Meeting added', edit ? undefined : 'After it, mark “It took place” in My results: only then it counts.');
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={edit ? 'Edit the client meeting' : 'Add a client meeting'}
      onClose={() => !saving && onClose()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="client-meeting" isLoading={saving} disabled={checking || blocked}>
            {edit ? <><Save size={16} /> {clashes ? 'Save anyway' : 'Save changes'}</> : <><Handshake size={16} /> {clashes ? 'Add anyway' : 'Add meeting'}</>}
          </Button>
        </>
      }
    >
      <form id="client-meeting" onSubmit={(e) => void save(e)} className="space-y-4">
        <Input id="meeting-client" label="Client" data-autofocus required maxLength={MEETING_LIMITS.client} autoComplete="off" list="meeting-clients" placeholder="Company name" value={form.client} onChange={(e) => set('client', e.target.value)} />
        <datalist id="meeting-clients">
          {(setup?.clients ?? []).map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Input id="meeting-client-people" label="Participants on the client’s side" required maxLength={MEETING_LIMITS.clientPeople} autoComplete="off" placeholder="Names, positions" value={form.clientPeople} onChange={(e) => set('clientPeople', e.target.value)} />
        <fieldset>
          <legend className={legend}>How</legend>
          <div className="flex flex-wrap gap-1.5">
            {MEETING_MODES.map((m) => (
              <label key={m} className={`${chipClass(form.mode === m)} cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#CC1F1F]`}>
                <input type="radio" name="meeting-mode" className="sr-only" checked={form.mode === m} onChange={() => setForm((f) => (f.mode === m ? f : { ...f, mode: m, place: '' }))} />
                {MEETING_MODE_LABELS[m]}
              </label>
            ))}
          </div>
        </fieldset>
        {form.mode === 'in_person' ? (
          <PlaceInput id="meeting-place" label="Place" required maxLength={MEETING_LIMITS.place} value={form.place} onChange={(value) => set('place', value)} />
        ) : (
          <Input id="meeting-place" label="Link or app" required maxLength={MEETING_LIMITS.place} autoComplete="off" placeholder="e.g. a Teams or Google Meet link" value={form.place} onChange={(e) => set('place', e.target.value)} />
        )}
        <Input id="meeting-date" label="Day" type="date" required min={edit ? undefined : shiftDay(today, -MEETING_BACK_DAYS)} value={form.date} onChange={(e) => set('date', e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <Input id="meeting-start" label="From" type="time" required value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
          <Input id="meeting-end" label="To" type="time" required value={form.endTime} onChange={(e) => set('endTime', e.target.value)} error={form.startTime && form.endTime && form.endTime <= form.startTime ? 'After the start' : undefined} />
        </div>
        {people.length > 0 && (
          <fieldset>
            <legend className={legend}>Other traders at the meeting (optional)</legend>
            <div className="flex flex-wrap gap-1.5">
              {people.map((p) => {
                const on = form.traders.includes(p.id);
                return (
                  <label key={p.id} className={`${chipClass(on)} cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#CC1F1F]`}>
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => set('traders', on ? form.traders.filter((id) => id !== p.id) : [...form.traders, p.id])} />
                    {p.name}
                  </label>
                );
              })}
            </div>
            <p className="mt-1 flex items-start gap-1.5 text-xs text-gray-500">
              <Users size={12} className="mt-0.5 shrink-0" aria-hidden="true" /> One entry counts for everyone on it. They get a notification.
            </p>
          </fieldset>
        )}
        <Clashes check={check} checking={checking} ready={ready} hint="Give the client, the day and the time to check whether the meeting is already in the calendar." />
        <Textarea id="meeting-note" label="Note (optional)" rows={2} maxLength={MEETING_LIMITS.note} value={form.note} onChange={(e) => set('note', e.target.value)} />
        <p className="text-xs text-gray-500">A meeting can be added up to {MEETING_BACK_DAYS} days after it took place. The board and the people on the meeting see it.</p>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  );
}
