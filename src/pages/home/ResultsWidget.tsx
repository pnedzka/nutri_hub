import { ArrowRight, Handshake, Target } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dayOf } from '../../../shared/dashboard';
import type { MyResults } from '../../../shared/myResults';
import { useAuth } from '../../lib/auth';
import { useNow } from '../../lib/useNow';
import { CallsTile, MeetingsTile, QuarterMargin } from '../results/parts';
import { MeetingList } from './MeetingList';
import { useMeetingDialogs } from './useMeetingDialogs';
import { useWidget } from './useWidget';
import { Widget, WidgetState } from './Widget';

const MAX_MEETINGS = 6;

/**
 * "My results" (Paweł 30.12.2026) for the traders of Trade: the quarter's margin, calls, this month's meetings and the
 * list of meetings with clients with "It took place". Someone who is not in the sales ranking does not see it.
 */
export function ResultsWidget({ className }: { className?: string }) {
  const now = useNow();
  const user = useAuth((s) => s.user);
  const { data, error, loading, reload } = useWidget<MyResults>('results');
  const { add, open, mark, busy, dialogs } = useMeetingDialogs({ day: dayOf(new Date()), reload });
  if (!user || (data && !data.inRanking)) return null;
  const meetings = data?.meetings.list ?? [];
  const waiting = meetings.filter((m) => !m.heldAt && new Date(m.startsAt).getTime() <= now).length;
  return (
    <Widget
      id="results"
      title="My results"
      icon={Target}
      className={className}
      action={
        <Link to="/results" className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 hover:text-[#CC1F1F] sm:h-8 pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]">
          All my results <ArrowRight size={16} />
        </Link>
      }
    >
      {loading ? (
        <WidgetState kind="loading" />
      ) : error || !data ? (
        <WidgetState kind="error">{error ?? 'No data.'}</WidgetState>
      ) : (
        <div className="@container"><div className="grid gap-6 @2xl:grid-cols-2">
          <div className="min-w-0">
            <QuarterMargin data={data} />
            <div className="mt-4 grid grid-cols-2 gap-3">
              <CallsTile data={data} />
              <MeetingsTile data={data} />
            </div>
          </div>
          <div className="min-w-0">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-gray-900">Meetings with clients</h3>
              <button
                type="button"
                onClick={add}
                className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-gray-700 hover:bg-gray-100 sm:h-8 pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
              >
                <Handshake size={16} className="text-violet-700" /> Add client meeting
              </button>
            </div>
            {waiting > 0 && <p className="mb-1 text-xs text-amber-800">{waiting === 1 ? '1 meeting has' : `${waiting} meetings have`} already started: mark it if it took place, so that it counts.</p>}
            {meetings.length ? (
              <MeetingList meetings={meetings.slice(0, MAX_MEETINGS)} me={user} busy={busy} onOpen={open} onMark={(m, held) => void mark(m, held)} />
            ) : (
              <p className="py-4 text-sm text-gray-500">No meetings yet. Add the ones you have planned; after each, mark that it took place.</p>
            )}
            {meetings.length > MAX_MEETINGS && (
              <Link to="/results" className="mt-2 inline-flex min-h-11 items-center text-sm link">
                {meetings.length - MAX_MEETINGS} more in My results
              </Link>
            )}
          </div>
        </div></div>
      )}
      {dialogs}
    </Widget>
  );
}
