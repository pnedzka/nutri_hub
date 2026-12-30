import { Phone } from 'lucide-react';
import { formatDay, formatNumber } from '../../../shared/format.ts';
import { dayOf } from '../../../shared/dashboard.ts';
import { heldInMonth, MEETING_MODE_LABELS, monthGoal, type ClientMeeting } from '../../../shared/clientMeetings.ts';
import type { CallsOfPeriod, ResultGoals } from '../../../shared/myResults.ts';
import { monthLabel, type SalesPeriod, type TraderActivity } from '../../../shared/salesApi.ts';
import { meetingsLabel, meetingsMet } from '../../../shared/salesPay.ts';
import { Pill } from '../../components/Pill';
import { EmptyState } from '../../components/States';
import { SectionCard } from './parts';

const Goal = ({ met }: { met: boolean | null }) => (met == null ? null : <Pill tone={met ? 'green' : 'amber'}>{met ? 'Threshold met' : 'Below the threshold'}</Pill>);

/** Calls per working day on the phone invoices, against the position's threshold. */
export function CallsList({ calls, goals }: { calls: CallsOfPeriod[]; goals: ResultGoals }) {
  if (!calls.length) return <EmptyState>No settled period yet: calls show after the T-Mobile invoice.</EmptyState>;
  return (
    <ul className="divide-y divide-gray-100 text-sm">
      <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-gray-500">
        <span>After {formatDay(calls[0].to)}</span>
        <span>Not settled yet, waiting for the T-Mobile invoice</span>
      </li>
      {calls.map((c) => (
        <li key={`${c.from}-${c.to}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
          <span className="text-gray-600">
            {formatDay(c.from)} – {formatDay(c.to)}
          </span>
          <span className="flex items-center gap-2 tabular-nums text-gray-900">
            <span>
              <span className="font-semibold">{c.perDay == null ? '–' : formatNumber(c.perDay)}</span> a day
              <span className="text-gray-500"> · {formatNumber(c.calls)} calls</span>
            </span>
            <Goal met={goals.callsPerDay == null || c.perDay == null ? null : c.perDay >= goals.callsPerDay} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The months of a period, the newest first ("2026-12"). */
function monthsOf(period: Pick<SalesPeriod, 'from' | 'to'>): string[] {
  const months: string[] = [];
  const last = period.from.slice(0, 7);
  const date = new Date(`${period.to.slice(0, 7)}-01T00:00:00Z`);
  while (date.toISOString().slice(0, 7) >= last && months.length < 24) {
    months.push(date.toISOString().slice(0, 7));
    date.setUTCMonth(date.getUTCMonth() - 1);
  }
  return months;
}

/** Meetings that took place, month by month, against the position's threshold. */
export function MeetingMonths({ meetings, goals, period }: { meetings: ClientMeeting[]; goals: ResultGoals; period: Pick<SalesPeriod, 'from' | 'to'> }) {
  const level = { meetings_in_person: goals.meetingsInPerson, meetings_video: goals.meetingsVideo };
  return (
    <ul className="divide-y divide-gray-100 text-sm">
      {monthsOf(period).map((month) => {
        const held = heldInMonth(meetings, month);
        return (
          <li key={month} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
            <span className="text-gray-600">{monthLabel(`${month}-01`, true)}</span>
            <span className="flex items-center gap-2 tabular-nums text-gray-900">
              {held.inPerson} in person · {held.video} video
              <Goal met={monthGoal(meetingsMet(level, held.inPerson, held.video), month, dayOf(new Date()))} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Calls and meetings of a trader in the board's report (Paweł 30.12.2026). */
export function ActivityCard({ data, period }: { data: TraderActivity; period: SalesPeriod }) {
  const goal = meetingsLabel(data.goals.meetingsInPerson, data.goals.meetingsVideo);
  return (
    <SectionCard title="Calls and meetings" icon={<Phone size={18} className="text-gray-400" aria-hidden="true" />} note="Phone calls analyser and the calendar">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <h3 className="mb-2 text-sm font-semibold text-gray-900">Calls{data.goals.callsPerDay != null && <span className="font-normal text-gray-500"> · threshold {data.goals.callsPerDay} a day</span>}</h3>
          <CallsList calls={data.calls} goals={data.goals} />
        </div>
        <div className="min-w-0">
          <h3 className="mb-2 text-sm font-semibold text-gray-900">Meetings that took place{goal && <span className="font-normal text-gray-500"> · threshold {goal} a month</span>}</h3>
          <MeetingMonths meetings={data.meetings} goals={data.goals} period={period} />
        </div>
      </div>
      {data.meetings.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-gray-700 hover:text-[#CC1F1F]">All {data.meetings.length} meetings of the period</summary>
          <ul className="divide-y divide-gray-100">
            {data.meetings.map((m) => (
              <li key={m.id} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="font-medium text-gray-900">{m.client}</span>
                  <span className="flex flex-wrap gap-1">
                    {m.addedLater && <Pill tone="amber" title="Added to the calendar only after it had ended">Added afterwards</Pill>}
                    <Pill tone={m.heldAt ? 'green' : 'muted'}>{m.heldAt ? 'Took place' : 'Not marked'}</Pill>
                  </span>
                </div>
                <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">
                  {formatDay(m.startsAt)} · {MEETING_MODE_LABELS[m.mode]} · {m.place} · client: {m.clientPeople}
                  {m.traders.length > 1 && ` · from us: ${m.traders.map((t) => t.name).join(', ')}`}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </SectionCard>
  );
}
