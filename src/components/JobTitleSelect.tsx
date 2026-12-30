import { useEffect, useState } from 'react';
import { levelOfTitle, otherTitles, PLAN_TITLES } from '../../shared/jobTitles.ts';
import { TEXT_MAX } from '../../shared/profile.ts';
import { useLang } from '../lib/lang';
import { usePeople } from '../lib/people';
import { Select } from './Field';
import { Input } from './Input';

const OTHER = '__other__';

/**
 * The job title, chosen from a list (Paweł, 30.12.2026): a title with a commission plan also sets the position in Sales
 * performance. "Other" opens a field for a title nobody has yet. `withPlan`: whether titles with a commission plan may be chosen.
 */
export function JobTitleSelect({ id, value, onChange, error, withPlan = true }: { id: string; value: string; onChange: (title: string) => void; error?: string; withPlan?: boolean }) {
  const { tr } = useLang();
  const { people, load } = usePeople();
  useEffect(() => void load(), [load]);
  const [typing, setTyping] = useState(false);
  // A title from before the list stays a choice of its own, so nothing changes until another one is picked.
  const others = otherTitles([...(people ?? []).map((p) => p.jobTitle), typing ? null : value]);
  const selected = levelOfTitle(value) ?? others.find((t) => t.toLowerCase() === value.trim().toLowerCase()) ?? '';
  return (
    <div className="min-w-0 space-y-2">
      <Select
        id={id}
        label={tr('Job title')}
        value={typing ? OTHER : selected}
        onChange={(e) => {
          const picked = e.target.value;
          setTyping(picked === OTHER);
          onChange(picked === OTHER ? '' : (PLAN_TITLES[picked as keyof typeof PLAN_TITLES] ?? picked));
        }}
        hint={levelOfTitle(value) ? tr('Sets the targets and commission in Sales performance.') : undefined}
      >
        <option value="">{tr('Not set')}</option>
        {withPlan && (
          <optgroup label={tr('With a commission plan')}>
            {Object.entries(PLAN_TITLES).map(([level, title]) => (
              <option key={level} value={level}>
                {title}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label={tr('Other positions')}>
          {others.map((title) => (
            <option key={title} value={title}>
              {title}
            </option>
          ))}
          <option value={OTHER}>{tr('Other (type it)')}</option>
        </optgroup>
      </Select>
      {typing && <Input id={`${id}-other`} aria-label={tr('New job title')} placeholder={tr('New job title')} autoComplete="off" autoFocus maxLength={TEXT_MAX} value={value} onChange={(e) => onChange(e.target.value)} />}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
