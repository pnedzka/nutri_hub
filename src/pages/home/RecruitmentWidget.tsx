import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronRight, UserRoundSearch } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDayTime, formatNumber } from '../../../shared/format';
import { MARK_LABELS, RECRUITMENT_API } from '../../../shared/recruitment';
import { NO_POSITION } from '../../../shared/recruitmentFilters';
import { MODE_LABELS } from '../../../shared/recruitmentInterviews';
import { OVERVIEW_DAYS, REPLY_LATE_AFTER, type OverviewInterview, type PositionProgress, type RecruitmentOverview, type WaitingItem, type WaitingKind } from '../../../shared/recruitmentOverview';
import { api } from '../../lib/api';
import { Widget, WidgetState } from './Widget';

// "Recruitment" on the home page (Paweł 31.12.2026, plan accepted): what waits for a move. Nothing is decided here;
// every row leads to the candidate's card or to the list already filtered.

const MAX_WAITING = 5;
const MAX_INTERVIEWS = 3;
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';
const TILE = 'block w-full min-w-0 rounded-lg bg-[#F5F5F5] px-4 py-3 text-left';

const workingDays = (days: number) => (days === 0 ? 'today' : `${days} working ${days === 1 ? 'day' : 'days'}`);
const isLate = (w: WaitingItem) => w.kind === 'reply' && w.days >= REPLY_LATE_AFTER;

/** A number of the top row: a link, a button that narrows the list below, or only the number. */
function Tile({ label, value, note, alert, to, onClick, pressed }: { label: string; value: number; note: string; alert?: boolean; to?: string; onClick?: () => void; pressed?: boolean }) {
  const active = Boolean(to || onClick);
  const content = (
    <>
      <span className={`flex items-center justify-between gap-1 text-xs font-semibold uppercase tracking-wider ${alert ? 'text-red-700' : 'text-gray-500'}`}>
        {label}
        {active && <ChevronRight size={14} className={`shrink-0 text-gray-400 group-hover:text-[#CC1F1F] ${pressed ? 'rotate-90' : ''}`} aria-hidden="true" />}
      </span>
      <span className={`mt-1 block text-2xl font-bold tabular-nums ${alert ? 'text-red-700' : 'text-gray-900'}`}>{formatNumber(value)}</span>
      <span className="block text-xs text-gray-600">{note}</span>
    </>
  );
  const look = `${TILE} group transition-colors hover:bg-gray-200/70 ${FOCUS}`;
  if (to) return <Link to={to} className={look}>{content}</Link>;
  if (onClick) return <button type="button" onClick={onClick} aria-pressed={pressed} className={`${look} ${pressed ? 'ring-1 ring-[#CC1F1F]' : ''}`}>{content}</button>;
  return <div className={TILE}>{content}</div>;
}

/** The name wraps under itself; the time on the right stays whole. */
function Row({ to, title, note, side, alert }: { to: string; title: string; note: string; side: string; alert?: boolean }) {
  return (
    <li>
      <Link to={to} className={`block rounded-lg px-2 py-2.5 hover:bg-gray-50 ${FOCUS}`}>
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words text-sm font-medium text-gray-900">{title}</span>
          <span className={`shrink-0 text-sm tabular-nums ${alert ? 'font-medium text-red-700' : 'text-gray-600'}`}>{side}</span>
        </span>
        <span className="block text-xs text-gray-500">{note}</span>
      </Link>
    </li>
  );
}

const WAITING_NOTE: Record<WaitingKind, (w: WaitingItem) => string> = {
  reply: () => 'Wrote to us, no answer yet',
  step: () => 'Rated Yes, nothing since',
  rate: (w) => `Interview not rated by ${(w.people ?? []).join(', ')}`,
};

const ANSWERS = { confirmed: 'confirmed', reschedule: 'asks for another time' } as const;
const interviewNote = (i: OverviewInterview) => [i.position, MODE_LABELS[i.mode], i.answer ? ANSWERS[i.answer] : 'no answer yet'].filter(Boolean).join(' · ');

const Heading = ({ children }: { children: ReactNode }) => <h3 className="px-2 text-sm font-semibold text-gray-900">{children}</h3>;

function Position({ p }: { p: PositionProgress }) {
  const total = p.toRate + p.yes + p.maybe + p.no;
  const parts = [
    { n: p.yes, color: 'bg-green-600' },
    { n: p.maybe, color: 'bg-orange-500' },
    { n: p.no, color: 'bg-red-600' },
  ];
  const query = new URLSearchParams({ position: p.id ?? NO_POSITION, ...(p.toRate ? { rating: 'none' } : {}) });
  return (
    <li>
      <Link to={`/recruitment?${query}`} className={`block rounded-lg px-2 py-2.5 hover:bg-gray-50 ${FOCUS}`}>
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words text-sm font-medium text-gray-900">
            {p.title}
            {!p.open && <span className="font-normal text-gray-500"> (closed)</span>}
          </span>
          <span className="shrink-0 text-sm tabular-nums text-gray-600">{p.toRate ? `${formatNumber(p.toRate)} to rate` : 'All rated'}</span>
        </span>
        <span className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
          {parts.map(({ n, color }) => n > 0 && <span key={color} className={color} style={{ width: `${(100 * n) / total}%` }} />)}
        </span>
        <span className="mt-1 block text-xs tabular-nums text-gray-500">
          {p.yes + p.maybe + p.no > 0 ? `${p.yes} ${MARK_LABELS.yes} · ${p.maybe} ${MARK_LABELS.maybe} · ${p.no} ${MARK_LABELS.no}` : 'No ratings yet'}
        </span>
      </Link>
    </li>
  );
}

function Content({ data }: { data: RecruitmentOverview }) {
  const [only, setOnly] = useState<WaitingKind | null>(null);
  const [all, setAll] = useState(false);
  const { waiting, interviews, positions } = data;
  const replies = waiting.filter((w) => w.kind === 'reply');
  const steps = waiting.filter((w) => w.kind === 'step');
  const shown = only ? waiting.filter((w) => w.kind === only) : waiting;
  const quiet = !waiting.length && !interviews.length;
  const toggle = (kind: WaitingKind) => () => setOnly((now) => (now === kind ? null : kind));
  return (
    <div className="@container">
      <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
        <Tile label="To rate" value={data.toRate} note={`${data.newToRate ? formatNumber(data.newToRate) : 'none'} from the last ${OVERVIEW_DAYS} days`} to="/recruitment?rating=none" />
        <Tile label="Waiting for reply" value={replies.length} note={replies.length ? `longest: ${workingDays(replies[0].days)}` : 'no e-mails waiting'} alert={replies.some(isLate)} onClick={replies.length ? toggle('reply') : undefined} pressed={only === 'reply'} />
        <Tile label="Interviews" value={interviews.length} note={`next ${OVERVIEW_DAYS} days`} />
        <Tile label="No next step" value={steps.length} note="rated Yes, nothing since" onClick={steps.length ? toggle('step') : undefined} pressed={only === 'step'} />
      </div>
      {quiet && <p className="mt-4 text-sm text-gray-500">No candidate is waiting for an answer or a next step.</p>}
      <div className={`mt-5 grid gap-6 ${quiet ? '' : '@3xl:grid-cols-2'}`}>
        {!quiet && (
          <div className="min-w-0 space-y-5">
            {waiting.length > 0 && (
              <div>
                <Heading>Needs attention</Heading>
                <ul className="mt-1 divide-y divide-gray-100" aria-label="Needs attention">
                  {(all ? shown : shown.slice(0, MAX_WAITING)).map((w, i) => (
                    <Row key={`${w.kind}-${w.candidateId}-${i}`} to={`/recruitment/${w.candidateId}`} title={w.name} note={WAITING_NOTE[w.kind](w)} side={workingDays(w.days)} alert={isLate(w)} />
                  ))}
                </ul>
                {shown.length > MAX_WAITING && (
                  <button type="button" onClick={() => setAll((a) => !a)} aria-expanded={all} className="inline-flex min-h-11 items-center px-2 text-sm link">
                    {all ? 'Show fewer' : `Show all ${shown.length}`}
                  </button>
                )}
              </div>
            )}
            {interviews.length > 0 && (
              <div>
                <Heading>Next interviews</Heading>
                <ul className="mt-1 divide-y divide-gray-100" aria-label="Next interviews">
                  {interviews.slice(0, MAX_INTERVIEWS).map((i) => <Row key={i.id} to={`/recruitment/${i.candidateId}`} title={i.name} note={interviewNote(i)} side={formatDayTime(i.startsAt)} />)}
                </ul>
              </div>
            )}
          </div>
        )}
        {positions.length > 0 && (
          <div className="min-w-0">
            <Heading>Positions</Heading>
            {/* Alone in a wide widget, the positions stand in two columns. */}
            <ul className={`mt-1 ${quiet ? 'grid gap-x-6 @3xl:grid-cols-2' : 'divide-y divide-gray-100'}`} aria-label="Positions">
              {positions.map((p) => <Position key={p.id ?? NO_POSITION} p={p} />)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

/** For the people who open Recruitment (canSeeWidget, shared/dashboard.ts); the server checks again. */
export function RecruitmentWidget({ className }: { className?: string }) {
  const [data, setData] = useState<RecruitmentOverview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<RecruitmentOverview>(`${RECRUITMENT_API}&view=overview`, { signal: controller.signal })
      .then(setData)
      .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    return () => controller.abort();
  }, []);
  return (
    <Widget
      id="recruitment"
      title="Recruitment"
      icon={UserRoundSearch}
      className={className}
      action={
        <Link to="/recruitment" className={`inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 hover:text-[#CC1F1F] sm:h-8 pointer-coarse:h-11 ${FOCUS}`}>
          Open Recruitment <ArrowRight size={16} />
        </Link>
      }
    >
      {error ? <WidgetState kind="error">{error}</WidgetState> : !data ? <WidgetState kind="loading" /> : <Content data={data} />}
    </Widget>
  );
}
