import { ICT_LEVELS } from '../../shared/salesApi.ts';
import { Select } from './Field';

/**
 * The person's position in the sales team (owner's decisions of 3.12.2026: Junior ICT, ICT, Senior ICT or Business
 * Development Manager), chosen in User
 * management when the account is created and under Edit. Sets the KPI thresholds of Sales performance.
 */
export function IctLevelSelect({ id, value, onChange, disabled }: { id: string; value: string; onChange: (level: string) => void; disabled?: boolean }) {
  return (
    <Select
      id={id}
      label="Position"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      hint="Sales team only. Sets the KPI thresholds in Sales performance."
    >
      <option value="">Not in the sales team</option>
      {ICT_LEVELS.map((level) => (
        <option key={level} value={level}>
          {level}
        </option>
      ))}
    </Select>
  );
}
