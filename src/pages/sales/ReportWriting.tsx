import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Mail, MessagesSquare, Sparkles, TrendingUp, type LucideIcon } from 'lucide-react';
import { LINES, TEAM_STAGES, TRADER_STAGES, expectedMs, share, shuffled, stageAt } from './writingProgress';

// The panel shown while Claude writes a monthly report (owner's request of 29.12.2026: a nice animation with a progress
// bar, what is being analysed, and loading lines like in The Sims). Progress and texts: writingProgress.ts.

export interface Writing {
  /** Whose report: a trader's name or "Team". */
  name: string;
  team: boolean;
  /** The place of this report in the run (0-based) and how many there are; one report is 0 of 1. */
  index: number;
  total: number;
  done?: boolean;
}

/** How long the full bar is shown before the report takes its place. */
export const WRITTEN_MS = 900;
const LINE_MS = 3_500;

const TRADER_ICONS: LucideIcon[] = [TrendingUp, Mail, Sparkles, MessagesSquare, AlertTriangle];
const TEAM_ICONS: LucideIcon[] = [TrendingUp, Sparkles, MessagesSquare, Mail, AlertTriangle];

export function ReportWriting({ name, team, index, total, done = false }: Writing) {
  const [lines] = useState(() => shuffled(LINES));
  const [begun] = useState(() => Date.now());
  const [now, setNow] = useState(begun);
  // The clock of the current report starts again with every report of a run.
  const [report, setReport] = useState(() => ({ index, start: begun, expected: expectedMs() }));
  if (report.index !== index) setReport({ index, start: now, expected: expectedMs() });

  // "Generate" of the last person sits at the bottom of the screen: the panel under it comes into view (the hidden copy
  // of the other layout, phone or table, does not scroll).
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // In braces: newer Chrome returns a promise here, which React would take for a cleanup function and crash.
    box.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  useEffect(() => {
    if (done) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [done]);

  const part = done ? 1 : share(now - report.start, report.expected);
  const percent = done ? 100 : Math.min(99, Math.floor(((index + part) / total) * 100));
  const stages = team ? TEAM_STAGES : TRADER_STAGES;
  const stage = stageAt(stages, part);
  const line = Math.floor((now - begun) / LINE_MS) % lines.length;
  const Icon = done ? Check : (team ? TEAM_ICONS : TRADER_ICONS)[stage];
  const title = done ? (total > 1 ? 'All reports are ready' : `${name}: the report is ready`) : total > 1 ? `Report ${index + 1} of ${total}: ${name}` : `Writing the report: ${name}`;

  return (
    <div ref={box} className="writing-in relative isolate my-2 scroll-mb-24 scroll-mt-24 overflow-hidden rounded-xl border border-red-100 bg-white p-4 text-left sm:p-5">
      <div className="pointer-events-none absolute inset-0 -z-10" aria-hidden="true">
        <div className="writing-blob -left-16 -top-28" />
        <div className="writing-blob writing-blob-b -bottom-36 right-10" />
      </div>
      <div className="flex items-center gap-3 sm:gap-4">
        <div className="relative grid h-11 w-11 sm:h-14 sm:w-14 shrink-0 place-items-center text-white" aria-hidden="true">
          <svg viewBox="0 0 56 56" className="writing-hex absolute inset-0 h-full w-full">
            <path d="M28 5 48 16.5v23L28 51 8 39.5v-23Z" fill="#CC1F1F" stroke="#CC1F1F" strokeWidth="6" strokeLinejoin="round" />
          </svg>
          <Icon key={done ? 'done' : stage} className="writing-in relative h-5 w-5 sm:h-6 sm:w-6" />
        </div>
        <div className="min-w-0 flex-1">
          <p role="status" className="text-sm font-semibold text-gray-900">
            {title}
          </p>
          {/* Two lines of room on a phone, so a longer text does not move the bar. */}
          <p key={done ? 'done' : line} className="writing-in min-h-10 text-sm text-gray-600 sm:min-h-5" aria-hidden="true">
            {done ? 'Everyone in the neighbourhood is happy.' : lines[line]}
          </p>
        </div>
        <p className="shrink-0 text-2xl font-semibold tabular-nums text-gray-900" aria-hidden="true">
          {percent}%
        </p>
      </div>
      <div
        role="progressbar"
        aria-label={`Writing: ${name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={done ? 'Ready' : `${percent}%, ${stages[stage].label}`}
        className="mt-4 h-3 overflow-hidden rounded-full bg-gray-200/70"
      >
        <div
          className="relative h-full overflow-hidden rounded-full bg-gradient-to-r from-[#8F1414] via-[#CC1F1F] to-[#F0785A] transition-[width] duration-300 ease-linear"
          style={{ width: `${Math.max(3, percent)}%` }}
        >
          <div className="writing-shine absolute inset-0 bg-gradient-to-r from-transparent via-white/50 to-transparent" />
        </div>
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
        {stages.map((s, i) => {
          const ready = done || i < stage;
          const current = !done && i === stage;
          return (
            <li key={s.label} aria-current={current ? 'step' : undefined} className={`flex items-center gap-1.5 ${current ? 'font-semibold text-gray-900' : 'text-gray-500'}`}>
              {ready ? (
                <Check className="h-3.5 w-3.5 text-green-700" aria-hidden="true" />
              ) : (
                <span className="grid h-3.5 w-3.5 place-items-center" aria-hidden="true">
                  <span className={`h-2 w-2 rounded-full ${current ? 'bg-[#CC1F1F]' : 'bg-gray-300'}`} />
                </span>
              )}
              {s.label}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
