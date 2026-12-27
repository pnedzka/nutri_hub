import { useEffect, useState } from 'react';
import { cleanOnboarding, LAPTOP_NAMES, LAPTOPS, type Laptop, type OnboardingInput } from '../../../shared/onboarding.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { usePeople } from '../../lib/people';

/** The new person's details: for a new list and to correct one. `withAccount`: the start date is kept in User management. */
export function OnboardingDialog({ start, withAccount = false, onClose, onSave }: {
  start: OnboardingInput | null;
  withAccount?: boolean;
  onClose: () => void;
  onSave: (input: OnboardingInput) => Promise<void>;
}) {
  const [form, setForm] = useState({ fullName: start?.fullName ?? '', jobTitle: start?.jobTitle ?? '', department: start?.department ?? '', startDate: start?.startDate ?? '', laptop: start?.laptop ?? ('mac' as Laptop) });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { people, load } = usePeople();
  useEffect(() => void load(), [load]);
  const departments = [...new Set([...(people ?? []).map((p) => p.department).filter((d): d is string => !!d), 'Trade', 'Administration', 'Logistics'])].sort();

  const save = async (field: HTMLFormElement) => {
    // A date typed only in part has an empty value; only the field knows about it.
    if (field.querySelector<HTMLInputElement>('#onboarding-start')?.validity.badInput) return setError('Start date: choose a day from the calendar.');
    setBusy(true);
    try {
      await onSave(cleanOnboarding(form));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={start ? 'Edit details' : 'Start an onboarding'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="onboarding-form" isLoading={busy}>{start ? 'Save' : 'Start'}</Button>
        </>
      }
    >
      <form id="onboarding-form" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(e.currentTarget); }}>
        {!start && <p>Start before you create the account: the equipment and a working phone come first.</p>}
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <Input id="onboarding-name" label="Full name" autoComplete="off" value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        <Input id="onboarding-department" label="Department" list="onboarding-departments" autoComplete="off" value={form.department} onChange={(e) => set({ department: e.target.value })} />
        <datalist id="onboarding-departments">{departments.map((d) => <option key={d} value={d} />)}</datalist>
        <Input id="onboarding-job" label="Job title" autoComplete="off" value={form.jobTitle} onChange={(e) => set({ jobTitle: e.target.value })} />
        <div>
          <Input id="onboarding-start" label="Start date" type="date" disabled={withAccount} value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          <p className="mt-1 text-xs text-gray-500">{withAccount ? 'Change it in User management.' : 'The due dates are counted from it.'}</p>
        </div>
        <Select id="onboarding-laptop" label="Equipment" value={form.laptop} onChange={(e) => set({ laptop: e.target.value as Laptop })} hint="Decides which tasks are on the list.">
          {LAPTOPS.map((l) => <option key={l} value={l}>{LAPTOP_NAMES[l]}</option>)}
        </Select>
      </form>
    </Dialog>
  );
}
