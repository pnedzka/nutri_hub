import { useLang } from '../lib/lang';
import { Select } from './Field';

interface Candidate {
  id: string;
  email: string;
  full_name: string | null;
  status?: string;
}

interface Props {
  id: string;
  value: string;
  onChange: (personId: string) => void;
  people: Candidate[];
  personId?: string;
  disabled?: boolean;
}

/** The active accounts other than the person, by name (User management: new account and Edit). */
function ColleagueSelect({ id, value, onChange, people, personId, disabled, label, hint, none }: Props & { label: string; hint: string; none: string }) {
  const options = people
    .filter((p) => p.id !== personId && (p.status !== 'deactivated' || p.id === value))
    .map((p) => ({ id: p.id, name: p.full_name || p.email }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  return (
    <Select id={id} label={label} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} hint={hint}>
      <option value="">{none}</option>
      {options.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </Select>
  );
}

/** The person's manager (profiles.manager_id): approves their leave, besides the administrators. */
export function ManagerSelect(props: Props) {
  const { tr } = useLang();
  return <ColleagueSelect {...props} label={tr('Manager')} none={tr('None (administrators approve)')} hint={tr("Approves this person's leave requests. Administrators can always approve.")} />;
}

/** The person's buddy (profiles.buddy_id): a colleague who helps them in the first weeks. */
export function BuddySelect(props: Props) {
  const { tr } = useLang();
  return <ColleagueSelect {...props} label={tr('Buddy')} none={tr('None')} hint={tr('A colleague who helps this person in the first weeks.')} />;
}
