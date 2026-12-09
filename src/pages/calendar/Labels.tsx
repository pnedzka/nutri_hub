import { useState, type FormEvent } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { LABEL_COLORS, LABEL_NAME_MAX, type CalendarLabel, type LabelColor } from '../../../shared/dashboard';
import { Button } from '../../components/Button';
import { Card, CardBody } from '../../components/Card';
import { Input } from '../../components/Input';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { addLabel, deleteLabel, updateLabel } from '../home/calendarApi';

// Calendar → Labels (decision of 9.12.2026; moved from the home page widget to the Calendar module the same day): administrators and "Manage calendar labels" keep the list
// of labels people choose for events. Each has a name and one of Google Calendar's colours, so the event has the
// same colour there.

const COLORS = Object.keys(LABEL_COLORS) as LabelColor[];

function ColorPicker({ name, value, onChange }: { name: string; value: LabelColor; onChange: (color: LabelColor) => void }) {
  return (
    <div role="radiogroup" aria-label={`Colour of ${name}`} className="flex flex-wrap gap-1">
      {COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={LABEL_COLORS[c].name}
          title={LABEL_COLORS[c].name}
          onClick={() => onChange(c)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full pointer-coarse:h-11 pointer-coarse:w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full text-white" style={{ backgroundColor: LABEL_COLORS[c].hex }}>
            {value === c && <Check size={14} />}
          </span>
        </button>
      ))}
    </div>
  );
}

function LabelRow({ label, onSaved, onDeleted }: { label: CalendarLabel; onSaved: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(label.name);
  const [color, setColor] = useState<LabelColor>(label.color);
  const [busy, setBusy] = useState(false);
  const changed = name.trim() !== label.name || color !== label.color;
  const save = async () => {
    setBusy(true);
    try {
      await updateLabel(label.id, { name, color });
      toast.success('Label saved');
      onSaved();
    } catch (err) {
      toast.error('Could not save the label', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await askConfirm(`Delete the label “${label.name}”?\n\nEvents that have it keep their colour in Google but lose the label here.`))) return;
    setBusy(true);
    try {
      await deleteLabel(label.id);
      toast.success('Label deleted');
      onDeleted();
    } catch (err) {
      toast.error('Could not delete the label', (err as Error).message);
      setBusy(false);
    }
  };
  return (
    <li className="space-y-2 py-3" data-testid="label-row">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input id={`label-${label.id}`} label="Name" maxLength={LABEL_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <Button variant="secondary" disabled={!changed || busy || !name.trim()} onClick={() => void save()} aria-label={`Save ${label.name}`}>
          Save
        </Button>
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy}
          aria-label={`Delete ${label.name}`}
          className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-[#CC1F1F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
        >
          <Trash2 size={16} />
        </button>
      </div>
      <ColorPicker name={label.name} value={color} onChange={setColor} />
    </li>
  );
}

export function Labels({ labels, onChanged }: { labels: CalendarLabel[]; onChanged: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [color, setColor] = useState<LabelColor>('7');
  const [adding, setAdding] = useState(false);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    setAdding(true);
    try {
      await addLabel({ name, color });
      toast.success('Label added');
      setName('');
      onChanged();
    } catch (err) {
      toast.error('Could not add the label', (err as Error).message);
    } finally {
      setAdding(false);
    }
  };
  return (
    <Card className="max-w-2xl">
      <CardBody className="space-y-3 text-sm">
        <p className="text-xs text-gray-500">People choose a label when they add an event. Its colour is also the event's colour in Google Calendar.</p>
        {labels.length > 0 ? (
          <ul className="divide-y divide-gray-100">
            {labels.map((l) => (
              <LabelRow key={`${l.id}-${l.name}-${l.color}`} label={l} onSaved={onChanged} onDeleted={onChanged} />
            ))}
          </ul>
        ) : (
          <p className="py-3 text-gray-500">No labels yet.</p>
        )}
        <form onSubmit={(e) => void add(e)} className="space-y-2 border-t border-gray-100 pt-3">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Input id="new-label" label="New label" placeholder="e.g. Trade fair" maxLength={LABEL_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <Button type="submit" disabled={adding || !name.trim()}>
              <Plus size={16} /> Add
            </Button>
          </div>
          <ColorPicker name="the new label" value={color} onChange={setColor} />
        </form>
      </CardBody>
    </Card>
  );
}
