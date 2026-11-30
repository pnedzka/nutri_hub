import { useState, type FormEvent } from 'react';
import { CalendarPlus } from 'lucide-react';
import { EVENT_LIMITS, type NewCalendarEvent } from '../../../shared/dashboard';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { useToast } from '../../lib/toast';
import { addEvent } from './calendarApi';

/** "Add event": a new event straight in the company's Google Calendar (decision of 30.11.2026). */
export function AddEventDialog({ day, onClose, onAdded }: { day: string; onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<Required<NewCalendarEvent>>({
    title: '', date: day, endDate: day, allDay: false, startTime: '09:00', endTime: '10:00', location: '', description: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof NewCalendarEvent>(key: K, value: NewCalendarEvent[K]) =>
    setForm((f) => ({ ...f, [key]: value, ...(key === 'date' && f.endDate < String(value) ? { endDate: String(value) } : {}) }));

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body: NewCalendarEvent = form.allDay
        ? { title: form.title, date: form.date, endDate: form.endDate, allDay: true, location: form.location, description: form.description }
        : { ...form, endDate: form.endDate };
      await addEvent(body);
      toast.success('Event added', 'It is in the company Google Calendar.');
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
      title="Add an event to the company calendar"
      onClose={() => !saving && onClose()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="add-event" isLoading={saving}>
            <CalendarPlus size={16} /> Add event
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
        <Input id="event-location" label="Place (optional)" maxLength={EVENT_LIMITS.location} value={form.location} onChange={(e) => set('location', e.target.value)} />
        <Textarea id="event-description" label="Description (optional)" rows={3} maxLength={EVENT_LIMITS.description} value={form.description} onChange={(e) => set('description', e.target.value)} />
        <p className="text-xs text-gray-500">Administrators, Board and Administration see it in the hub, and everyone who has the company Google Calendar sees it there.</p>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </form>
    </Dialog>
  );
}
