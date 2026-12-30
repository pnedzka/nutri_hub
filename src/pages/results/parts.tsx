import type { ReactNode } from 'react';
import { formatDay, formatNumber } from '../../../shared/format.ts';
import { CALLS_NOTE, costsPendingText, type MyResults } from '../../../shared/myResults.ts';
import { FORECAST_FROM_DAY, eur, monthLabel, pct, quarterForecast, quarterLabel, targetPct } from '../../../shared/salesApi.ts';
import { meetingsLabel, meetingsMet } from '../../../shared/salesPay.ts';
import { MissingCostsNote } from '../../components/MissingCostsNote';
import { GoalBar } from '../sales/charts';
import { syncedNote } from '../sales/format';

/** The quarter's margin against the break-even and the target, with the flag of invoices without costs. */
export function QuarterMargin({ data }: { data: MyResults }) {
  const { quarter: q, result: r } = data;
  const name = quarterLabel(q.from);
  if (!r) return <p className="text-sm text-gray-600">The result cannot be read right now. Try again in a moment.</p>;
  const missing = <MissingCostsNote text={costsPendingText(r)} />;
  const m = r.margin;
  if (!m)
    return (
      <>
        <p className="text-sm text-gray-600">{r.inNutriflow ? `No margin in ${name} yet.` : 'The Financial Department has not connected your margin yet.'}</p>
        {r.inNutriflow && missing}
      </>
    );
  const running = q.day < q.days;
  const forecast = running && q.day >= FORECAST_FROM_DAY ? quarterForecast(m.eur, q.day, q.days) : null;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm text-gray-600">
          Result in {name} <span className="text-gray-500">· day {q.day} of {q.days}</span>
        </p>
        {m.breakEvenEur != null && (
          <p className="text-sm tabular-nums text-gray-900">
            <span className="font-semibold">{pct(targetPct(m.eur, m.breakEvenEur))}</span> of break-even<span className="text-gray-500"> · {pct(targetPct(m.eur, m.targetEur))} of target</span>
          </p>
        )}
      </div>
      <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900">{eur(m.eur)}</p>
      <div className="mt-2">
        <GoalBar value={Number(m.eur)} breakEven={m.breakEvenEur == null ? null : Number(m.breakEvenEur)} target={m.targetEur == null ? null : Number(m.targetEur)} label={`Result ${eur(m.eur)}, break-even ${eur(m.breakEvenEur)}, target ${eur(m.targetEur)}`} />
      </div>
      <p className="mt-1 text-xs text-gray-500">
        {m.breakEvenEur == null ? 'Your position is not set yet, so there is no break-even or target.' : `${eur(m.breakEvenEur)} break-even · ${eur(m.targetEur)} target`}
        {forecast != null && m.breakEvenEur != null && ` · at this pace ${eur(forecast)} by ${formatDay(q.to)}`}
        {running && forecast == null && m.breakEvenEur != null && ` · forecast from day ${FORECAST_FROM_DAY}`}
      </p>
      {m.salesWeightPct != null ? (
        <p className="mt-1 text-xs text-gray-500">
          Purchases count in full, sales at {pct(m.salesWeightPct)} of their margin ({eur(m.salesCountedEur ?? 0)}).
        </p>
      ) : m.purchaseCountedEur !== 0 && (
        <p className="mt-1 text-xs text-gray-500">
          Including {eur(m.purchaseCountedEur)} from purchases ({pct(m.purchaseWeightPct)} of their margin).
        </p>
      )}
      {missing}
      <p className="mt-2 text-xs text-gray-500">{syncedNote(m.syncedAt)}.</p>
    </>
  );
}

export function Tile({ label, value, goal, met }: { label: string; value: ReactNode; goal?: ReactNode; met?: boolean | null }) {
  return (
    <div className="min-w-0 rounded-lg bg-[#F5F5F5] px-4 py-3">
      <span className="block text-xs font-semibold uppercase tracking-wider text-gray-500">{label}</span>
      <span className="mt-1 block text-xl font-bold tabular-nums text-gray-900">{value}</span>
      {goal && <span className={`mt-0.5 block text-xs ${met == null ? 'text-gray-500' : met ? 'text-green-800' : 'text-amber-800'}`}>{goal}</span>}
    </div>
  );
}

export function CallsTile({ data }: { data: MyResults }) {
  const c = data.calls[0];
  const goal = data.goals.callsPerDay;
  const met = c?.perDay == null || goal == null ? null : c.perDay >= goal;
  return (
    <Tile
      label="Calls a day"
      value={c?.perDay == null ? '–' : formatNumber(c.perDay)}
      met={met}
      goal={
        <>
          {goal != null && `threshold ${goal}${met == null ? '' : met ? ', met' : ', not met'}`}
          <span className="block text-gray-500">{c && `${formatDay(c.from)} – ${formatDay(c.to)}`}</span>
          <span className="block text-gray-500">{CALLS_NOTE}</span>
        </>
      }
    />
  );
}

export function MeetingsTile({ data }: { data: MyResults }) {
  const { inPerson, video, month } = data.meetings;
  const goal = meetingsLabel(data.goals.meetingsInPerson, data.goals.meetingsVideo);
  // The month is still running: a threshold not met yet is not a miss.
  const met = meetingsMet({ meetings_in_person: data.goals.meetingsInPerson, meetings_video: data.goals.meetingsVideo }, inPerson, video) || null;
  return (
    <Tile
      label={`Meetings in ${monthLabel(`${month}-01`)}`}
      value={inPerson + video}
      met={met}
      goal={
        <>
          {goal && `threshold ${goal}${met ? ', met' : ''}`}
          <span className="block text-gray-500">{inPerson} in person, {video} video that took place</span>
        </>
      }
    />
  );
}
