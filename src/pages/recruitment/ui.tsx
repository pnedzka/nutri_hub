import { Check, X, type LucideIcon } from 'lucide-react';
import { MARKS, MARK_LABELS, MARK_VALUES, STATUS_LABELS, markOf, type CandidateMark, type CandidateStatus } from '../../../shared/recruitment.ts';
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

const LOOK: Record<CandidateMark, { icon: LucideIcon | null; idle: string; full: string }> = {
  yes: { icon: Check, idle: 'border-green-600 text-green-700', full: 'border-green-600 bg-green-600 text-white' },
  maybe: { icon: null, idle: 'border-orange-500 text-orange-600', full: 'border-orange-500 bg-orange-500 text-white' },
  no: { icon: X, idle: 'border-red-600 text-red-600', full: 'border-red-600 bg-red-600 text-white' },
};

/** A tick, a cross, or a question mark in the orange circle, as in Strefa Pracuj.pl. */
function Sign({ mark, size }: { mark: CandidateMark; size: number }) {
  const { icon: Icon } = LOOK[mark];
  return Icon ? <Icon size={size} strokeWidth={3} /> : <span aria-hidden="true" className="font-bold leading-none" style={{ fontSize: size }}>?</span>;
}

/** The rating as one sign: a green tick, an orange circle or a red cross (30.12.2026, instead of stars). */
export function Mark({ value }: { value: number | null }) {
  const mark = markOf(value);
  if (!mark) return null;
  return (
    <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${LOOK[mark].full}`} role="img" aria-label={`Rating: ${MARK_LABELS[mark]}`} title={MARK_LABELS[mark]}>
      <Sign mark={mark} size={12} />
    </span>
  );
}

/** The sign alone, next to its name (the filter of the list). */
export function MarkSign({ mark }: { mark: CandidateMark }) {
  return (
    <span aria-hidden="true" className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${LOOK[mark].full}`}>
      <Sign mark={mark} size={12} />
    </span>
  );
}

/** The three signs as buttons; a second click on the chosen one clears it. */
export function MarkButtons({ value, onChange, disabled }: { value: number | null; onChange: (value: number | null) => void; disabled?: boolean }) {
  const current = markOf(value);
  return (
    <div className="flex items-center gap-2" role="group" aria-label="Rating">
      {MARKS.map((mark) => (
        <button
          key={mark}
          type="button"
          disabled={disabled}
          aria-label={MARK_LABELS[mark]}
          title={MARK_LABELS[mark]}
          aria-pressed={current === mark}
          onClick={() => onChange(current === mark ? null : MARK_VALUES[mark])}
          className={`inline-flex h-11 w-11 items-center justify-center rounded-full border-2 transition-colors disabled:opacity-50 sm:h-9 sm:w-9 pointer-coarse:h-11 pointer-coarse:w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 focus-visible:ring-offset-1 ${
            current === mark ? LOOK[mark].full : `bg-white hover:bg-gray-50 ${LOOK[mark].idle}`
          }`}
        >
          <Sign mark={mark} size={18} />
        </button>
      ))}
    </div>
  );
}
