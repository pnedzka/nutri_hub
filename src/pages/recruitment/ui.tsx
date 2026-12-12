import { Star } from 'lucide-react';
import { STATUS_LABELS, type CandidateStatus } from '../../../shared/recruitment.ts';
import { Pill, type PillTone } from '../../components/Pill';

const TONES: Record<CandidateStatus, PillTone> = {
  new: 'amber',
  screening: 'blue',
  interview: 'purple',
  offer: 'brand',
  hired: 'green',
  rejected: 'muted',
};

export function StatusPill({ status }: { status: CandidateStatus }) {
  return <Pill tone={TONES[status]}>{STATUS_LABELS[status]}</Pill>;
}

/** The rating as stars; with `onChange` the stars are buttons (a second click on the same star clears it). */
export function Stars({ value, onChange, disabled }: { value: number | null; onChange?: (value: number | null) => void; disabled?: boolean }) {
  if (!onChange) {
    if (!value) return null;
    return (
      <span className="inline-flex items-center gap-0.5 text-amber-500" aria-label={`Rating ${value} of 5`}>
        {Array.from({ length: value }, (_, i) => (
          <Star key={i} size={12} fill="currentColor" />
        ))}
      </span>
    );
  }
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          disabled={disabled}
          aria-label={`${n} star${n === 1 ? '' : 's'}`}
          aria-pressed={(value ?? 0) >= n}
          onClick={() => onChange(value === n ? null : n)}
          className="inline-flex h-11 w-9 sm:h-8 sm:w-8 items-center justify-center rounded text-amber-500 hover:bg-amber-50 disabled:opacity-50"
        >
          <Star size={20} fill={(value ?? 0) >= n ? 'currentColor' : 'none'} />
        </button>
      ))}
    </div>
  );
}
