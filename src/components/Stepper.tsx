import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useLang } from '../lib/lang';

// The step indicator of a wizard (User management → Add user, 13.12.2026). Wider screens: circles on a line, a done
// step red with a tick and a short note of what was entered, the current one ringed, a skipped one dashed, a step
// with a problem marked "!". Phones: "2. Team and role · Step 2 of 7" with a bar of segments; a tap opens the list.
// Steps already visited can be clicked; going forward is up to the page's "Next", which checks the current step.

export interface StepperStep {
  id: string;
  label: string;
  /** The longer title shown on phones. */
  title?: string;
  /** What was entered, under a done step (e.g. the person's name). */
  hint?: string;
  skipped?: boolean;
  problem?: boolean;
  /**
   * For steps that are done by what is ticked in them, not by having been opened (an onboarding): each can be opened
   * at any time.
   */
  done?: boolean;
}

type State = 'done' | 'current' | 'todo' | 'skipped' | 'problem';

function stateOf(step: StepperStep, index: number, current: number, reached: number): State {
  if (index === current) return 'current';
  if (step.problem) return 'problem';
  if (step.skipped) return 'skipped';
  return (step.done ?? index <= reached) ? 'done' : 'todo';
}

function Dot({ state, number, small }: { state: State; number: number; small?: boolean }) {
  const size = small ? 'h-6 w-6 text-xs' : 'h-8 w-8 text-[13px]';
  const look: Record<State, string> = {
    done: 'border-[#CC1F1F] bg-[#CC1F1F] text-white',
    current: 'border-[#CC1F1F] bg-white text-[#CC1F1F] ring-4 ring-[#CC1F1F]/15',
    todo: 'border-gray-200 bg-white text-gray-500',
    skipped: 'border-dashed border-gray-300 bg-white text-gray-500',
    problem: 'border-[#CC1F1F] bg-white text-[#CC1F1F]',
  };
  return (
    <span className={`relative z-10 grid shrink-0 place-items-center rounded-full border-2 font-semibold transition-colors ${size} ${look[state]}`} aria-hidden>
      {state === 'done' ? <Check size={small ? 12 : 15} strokeWidth={3} /> : state === 'problem' ? '!' : number}
    </span>
  );
}

const STATE_NAMES = { done: 'done', current: 'current step', todo: 'not started', skipped: 'skipped', problem: 'needs a fix' } as const satisfies Record<State, string>;

export function Stepper({
  steps,
  current,
  reached,
  onSelect,
  compact = false,
  label,
}: {
  steps: StepperStep[];
  /** Index of the step shown now. */
  current: number;
  /** The furthest step visited (it and the ones before can be clicked). */
  reached: number;
  onSelect: (index: number) => void;
  /** The phone's look on every screen, for a wizard inside a step of another one. */
  compact?: boolean;
  label?: string;
}) {
  const { tr } = useLang();
  const [open, setOpen] = useState(false);
  const step = steps[current];
  const pick = (i: number) => {
    setOpen(false);
    onSelect(i);
  };
  const clickable = (i: number) => i !== current && (steps[i].done !== undefined || i <= reached) && !steps[i].skipped;

  return (
    <nav aria-label={label ?? tr('Steps')} className="rounded-xl border border-gray-100 bg-white">
      {/* Wider screens: the whole line. */}
      <ol className={`hidden px-4 py-4 ${compact ? '' : 'sm:flex'}`}>
        {steps.map((s, i) => {
          const state = stateOf(s, i, current, reached);
          const lineDone = s.done ?? i + 1 <= reached;
          return (
            <li key={s.id} className="relative flex flex-1 flex-col items-center text-center">
              {i < steps.length - 1 && (
                <span className={`absolute top-4 left-[calc(50%+20px)] right-[calc(-50%+20px)] h-0.5 transition-colors ${lineDone ? 'bg-[#CC1F1F]' : 'bg-gray-200'}`} aria-hidden />
              )}
              <button
                type="button"
                onClick={() => pick(i)}
                disabled={!clickable(i)}
                aria-current={i === current ? 'step' : undefined}
                aria-label={`${i + 1}. ${s.label}, ${tr(STATE_NAMES[state])}`}
                className="group flex flex-col items-center rounded-lg px-1 outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]/40 disabled:cursor-default enabled:cursor-pointer"
              >
                <Dot state={state} number={i + 1} />
                <span className={`mt-2 text-xs font-semibold ${state === 'todo' || state === 'skipped' ? 'text-gray-500' : 'text-gray-900'} group-enabled:group-hover:text-[#CC1F1F]`}>{s.label}</span>
                <span className="mt-0.5 block max-w-[7.5rem] truncate text-xs text-gray-500">
                  {state === 'current' ? tr('Now') : state === 'skipped' ? tr('Not needed') : state === 'problem' ? tr('Needs a fix') : state === 'done' || s.done !== undefined ? s.hint ?? '' : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {/* Phones: the current step and a bar; a tap shows the list. */}
      <div className={`px-4 py-3 ${compact ? '' : 'sm:hidden'}`}>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full min-h-11 items-center justify-between gap-3 text-left">
          <span className="text-[15px] font-semibold text-gray-900">
            {current + 1}. {step.title ?? step.label}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-xs text-gray-500">
            {tr('Step {n} of {total}', { n: current + 1, total: steps.length })}
            <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </span>
        </button>
        <div className="mt-1 flex gap-1" aria-hidden>
          {steps.map((s, i) => (
            <span
              key={s.id}
              className={`h-1.5 flex-1 rounded-full ${
                s.problem ? 'bg-[#CC1F1F]/40' : (s.done ?? (i < current || (i <= reached && !s.skipped))) && i !== current ? 'bg-[#CC1F1F]' : i === current ? 'bg-gradient-to-r from-[#CC1F1F] from-50% to-[#F3C4C4] to-50%' : 'bg-gray-200'
              }`}
            />
          ))}
        </div>
        {open && (
          <ol className="mt-3 border-t border-gray-100 pt-1">
            {steps.map((s, i) => {
              const state = stateOf(s, i, current, reached);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => pick(i)}
                    disabled={!clickable(i)}
                    aria-current={i === current ? 'step' : undefined}
                    className="flex w-full min-h-11 items-center gap-3 py-1.5 text-left disabled:cursor-default"
                  >
                    <Dot state={state} number={i + 1} small />
                    <span className="min-w-0">
                      <span className={`block text-sm font-semibold ${state === 'todo' || state === 'skipped' ? 'text-gray-500' : 'text-gray-900'}`}>{s.label}</span>
                      {(state === 'done' || s.done !== undefined) && s.hint && <span className="block truncate text-xs text-gray-500">{s.hint}</span>}
                      {state === 'skipped' && <span className="block text-xs text-gray-500">{tr('Not needed')}</span>}
                      {state === 'problem' && <span className="block text-xs text-[#CC1F1F]">{tr('Needs a fix')}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </nav>
  );
}
