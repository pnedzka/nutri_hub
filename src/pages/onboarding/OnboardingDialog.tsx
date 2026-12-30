import { useEffect, useState } from 'react';
import { cleanOnboarding, LAPTOP_NAMES_PL, LAPTOPS, type Laptop, type OnboardingInput } from '../../../shared/onboarding.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { JobTitleSelect } from '../../components/JobTitleSelect';
import { usePeople } from '../../lib/people';
import { problemOf } from './common';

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
    if (field.querySelector<HTMLInputElement>('#onboarding-start')?.validity.badInput) return setError('Data startu: wybierz dzień z kalendarza.');
    setBusy(true);
    try {
      await onSave(cleanOnboarding(form));
    } catch (e) {
      setError(problemOf(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={start ? 'Zmień dane' : 'Rozpocznij wdrożenie'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Anuluj</Button>
          <Button type="submit" form="onboarding-form" isLoading={busy}>{start ? 'Zapisz' : 'Rozpocznij'}</Button>
        </>
      }
    >
      <form id="onboarding-form" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(e.currentTarget); }}>
        {!start && <p>Zacznij przed założeniem konta: najpierw sprzęt i działający telefon.</p>}
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <Input id="onboarding-name" label="Imię i nazwisko" autoComplete="off" value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        <Input id="onboarding-department" label="Dział" list="onboarding-departments" autoComplete="off" value={form.department} onChange={(e) => set({ department: e.target.value })} />
        <datalist id="onboarding-departments">{departments.map((d) => <option key={d} value={d} />)}</datalist>
        <JobTitleSelect id="onboarding-job" value={form.jobTitle} onChange={(jobTitle) => set({ jobTitle })} />
        <div>
          <Input id="onboarding-start" label="Data startu" type="date" disabled={withAccount} value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          <p className="mt-1 text-xs text-gray-500">{withAccount ? 'Zmienisz ją w User management.' : 'Od niej liczymy terminy zadań.'}</p>
        </div>
        <Select id="onboarding-laptop" label="Sprzęt" value={form.laptop} onChange={(e) => set({ laptop: e.target.value as Laptop })} hint="Od tego zależy, które zadania są na liście.">
          {LAPTOPS.map((l) => <option key={l} value={l}>{LAPTOP_NAMES_PL[l]}</option>)}
        </Select>
      </form>
    </Dialog>
  );
}
