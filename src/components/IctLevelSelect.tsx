import { ICT_LEVELS } from '../../shared/salesApi.ts';
import { Select } from './Field';

/**
 * The person's position as a trader (owner's decision of 3.12.2026: one of three ICT levels), chosen in User
 * management when the account is created and under Edit. Sets the KPI thresholds of Sales performance.
 */
export function IctLevelSelect({ id, value, onChange, disabled }: { id: string; value: string; onChange: (level: string) => void; disabled?: boolean }) {
  return (
    <Select
      id={id}
      label="Position (ICT level)"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      hint="Traders only. Sets their KPI thresholds in Sales performance."
    >
      <option value="">Not a trader</option>
      {ICT_LEVELS.map((level) => (
        <option key={level} value={level}>
          {level}
        </option>
      ))}
    </Select>
  );
}
