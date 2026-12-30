import type { ReactNode } from 'react';
import { Check, Minus } from 'lucide-react';

export interface StepTile {
  key: string;
  state: 'done' | 'current' | 'next' | 'skipped';
  /** The person (or company) of the step. */
  who: string;
  label: string;
  /** Instead of the usual caption ("Done", "Waiting now", "Next", "Skipped"). */
  caption?: string;
  /** Smaller lines under the label: when, since when. */
  extra?: ReactNode;
}

const CAPTIONS: Record<StepTile['state'], string> = { done: 'Done', current: 'Waiting now', next: 'Next', skipped: 'Skipped' };
const LOOKS: Record<StepTile['state'], string> = {
  done: 'border-green-200 bg-green-50',
  current: 'border-[#CC1F1F] bg-red-50',
  next: 'border-gray-100 bg-white',
  skipped: 'border-dashed border-gray-200 bg-white',
};

/** The steps of a contract or a complaint as tiles: what is done, whom it waits for now and what comes next. */
export function StepTiles({ label, steps }: { label: string; steps: StepTile[] }) {
  return (
    <ol aria-label={label} className="flex flex-col gap-3 sm:flex-row sm:gap-2">
      {steps.map((step, i) => (
        <li key={step.key} aria-current={step.state === 'current' ? 'step' : undefined} className={`min-w-0 flex-1 break-words rounded-lg border px-3 py-2 text-sm ${LOOKS[step.state]}`}>
          <p className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
            {step.state === 'done' ? <Check size={14} className="text-green-700" aria-hidden /> : step.state === 'skipped' ? <Minus size={14} aria-hidden /> : <span aria-hidden>{i + 1}.</span>}
            {step.caption ?? CAPTIONS[step.state]}
          </p>
          {step.who && <p className="font-medium text-gray-900">{step.who}</p>}
          <p className="text-gray-600">{step.label}</p>
          {step.extra && <div className="text-xs text-gray-500">{step.extra}</div>}
        </li>
      ))}
    </ol>
  );
}
