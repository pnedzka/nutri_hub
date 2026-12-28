import { ICT_LEVELS } from '../../shared/salesApi.ts';
import { useLang } from '../lib/lang';
import { Select } from './Field';

/**
 * The person's position in the sales team (owner's decisions of 3.12.2026: Junior ICT, ICT, Senior ICT or Business
 * Development Manager), chosen in User
 * management when the account is created and under Edit. Sets the KPI thresholds of Sales performance.
 */
export function IctLevelSelect({ id, value, onChange, disabled }: { id: string; value: string; onChange: (level: string) => void; disabled?: boolean }) {
  const { tr } = useLang();
  return (
    <Select
      id={id}
      label={tr('Position')}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      hint={tr('Sales team only. Sets the KPI thresholds in Sales performance.')}
    >
      <option value="">{tr('Not in the sales team')}</option>
      {ICT_LEVELS.map((level) => (
        <option key={level} value={level}>
          {level}
        </option>
      ))}
    </Select>
  );
}
