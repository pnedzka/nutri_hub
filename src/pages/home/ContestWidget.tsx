import { Medal } from 'lucide-react';
import type { Contest, ContestResult } from '../../../shared/contest';
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../lib/auth';
import { formatEur } from './format';
import { useWidget } from './useWidget';
import { Widget } from './Widget';

const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

/**
 * Sales contests of the person (administrators: all), one card each: the running one, the one that ended in the last
 * 7 days with its final ranking, and the next one, announced before it starts. Nothing for anyone else. The score
 * mixes the number of contracts and their value in EUR, each against the leader (shared/contest.ts).
 */
export function ContestWidget() {
  const { data } = useWidget<{ results: ContestResult[] }>('contest');
  return data?.results?.map((result) =>
    result.status === 'upcoming' ? <UpcomingContest key={result.contest.id} result={result} /> : <ContestRanking key={result.contest.id} result={result} />,
  );
}

function Rules({ contest }: { contest: Contest }) {
  return (
    <div className="mt-4 space-y-1 text-xs text-gray-500">
      {contest.prize && <p className="font-medium text-gray-700">Prize: {contest.prize}</p>}
      <p>
        Points: {contest.weightCount}% number of contracts, {100 - contest.weightCount}% their value in EUR, each against the leader. Sales and
        purchase contracts, without cancelled ones.
      </p>
    </div>
  );
}

function UpcomingContest({ result: { contest, entries } }: { result: ContestResult }) {
  const me = useAuth((s) => s.user?.id);
  return (
    <Widget
      id={`contest-${contest.id}`}
      title={contest.name}
      icon={Medal}
      action={<span className="text-xs font-medium text-gray-500">Starts {day(contest.startsOn)}</span>}
    >
      <p className="text-sm text-gray-900">
        {entries.some((e) => e.id === me) && <span className="font-semibold">You take part. </span>}
        The contest runs {day(contest.startsOn)} – {day(contest.endsOn)}. The ranking appears here on the first day.
      </p>
      {/* Even columns: two on a phone (one on the narrowest), three or more on a tablet; a long name wraps. */}
      <ul
        className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-3 gap-y-2.5 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]"
        aria-label="Participants"
      >
        {entries.map((entry) => (
          <li key={entry.id} className="flex min-w-0 items-center gap-2 text-[13px] leading-tight text-gray-900 sm:text-sm">
            <Avatar name={entry.name} email="" url={entry.avatarUrl} size="sm" />
            <span className="min-w-0 break-words">{entry.name}</span>
          </li>
        ))}
      </ul>
      <Rules contest={contest} />
    </Widget>
  );
}

function ContestRanking({ result }: { result: ContestResult }) {
  const me = useAuth((s) => s.user?.id);
  const { contest, entries, leader, daysLeft } = result;
  const finished = result.status === 'finished';
  const best = finished ? 'Best result' : 'You lead';
  const mine = entries.find((e) => e.id === me);
  const place = mine ? entries.indexOf(mine) + 1 : null;
  return (
    <Widget
      id={`contest-${contest.id}`}
      title={contest.name}
      icon={Medal}
      action={
        <span className="text-xs font-medium text-gray-500">
          {day(contest.startsOn)} – {day(contest.endsOn)} · {finished ? 'final ranking' : daysLeft === 1 ? 'last day' : `${daysLeft} days left`}
        </span>
      }
    >
      {mine && place && (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
          <div className="rounded-lg bg-[#F5F5F5] px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Your place</p>
            <p className="mt-1 text-2xl font-bold text-gray-900">
              {leader ? place : '–'}
              <span className="ml-1 text-sm font-medium text-gray-500">of {entries.length}</span>
            </p>
            <p className="text-xs text-gray-500">{mine.score} points</p>
          </div>
          <div className="rounded-lg bg-[#F5F5F5] px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Contracts</p>
            <p className="mt-1 text-2xl font-bold text-gray-900">{mine.contracts}</p>
            <p className="text-xs text-gray-500">
              {!leader ? (finished ? 'No contracts' : 'No contracts yet') : leader.contracts > mine.contracts ? `${leader.contracts - mine.contracts} to the leader` : best}
            </p>
          </div>
          <div className="col-span-2 rounded-lg bg-[#F5F5F5] px-4 py-3 sm:col-span-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Value</p>
            <p className="mt-1 text-2xl font-bold text-gray-900">{formatEur(mine.eur ?? 0)}</p>
            <p className="text-xs text-gray-500">
              {!leader?.eur ? (finished ? 'No value' : 'No value yet') : leader.eur > (mine.eur ?? 0) ? `${formatEur(leader.eur - (mine.eur ?? 0))} to the leader` : best}
            </p>
          </div>
        </div>
      )}
      <ol className="-mx-2 space-y-1">
        {entries.map((entry, index) => (
          <li key={entry.id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 sm:gap-3 ${entry.id === me ? 'bg-[#CC1F1F]/5' : ''}`}>
            <span
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${leader && index < 3 ? 'bg-[#CC1F1F]/10 text-[#CC1F1F]' : 'text-gray-500'}`}
            >
              {leader ? index + 1 : '–'}
            </span>
            <Avatar name={entry.name} email="" url={entry.avatarUrl} size="sm" />
            {/* Name, contracts, points and the bar under them; on a phone the contracts go below the bar, so that the
                name is never cut by the amounts administrators see. */}
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1 sm:gap-x-3">
              <p className={`min-w-0 flex-1 break-words text-sm text-gray-900 ${entry.id === me ? 'font-semibold' : 'font-medium'}`}>{entry.name}</p>
              <p className="order-last w-full text-xs text-gray-500 sm:order-none sm:w-auto">
                {entry.contracts} {entry.contracts === 1 ? 'contract' : 'contracts'}
                {entry.eur !== null && entry.id !== me && ` · ${formatEur(entry.eur)}`}
              </p>
              <p className="shrink-0 text-right text-sm font-bold text-gray-900 sm:min-w-16">
                {entry.score} <span className="text-xs font-medium text-gray-500">pts</span>
              </p>
              <div className="h-1.5 w-full rounded-full bg-gray-100" aria-hidden="true">
                <div className="h-1.5 rounded-full bg-[#CC1F1F]" style={{ width: `${Math.max(entry.score, 0)}%` }} />
              </div>
            </div>
          </li>
        ))}
      </ol>
      <Rules contest={contest} />
    </Widget>
  );
}
