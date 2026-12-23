import { useEffect, useRef, useState } from 'react';
import { Gauge, RefreshCw } from 'lucide-react';
import { domAnimation, LazyMotion, MotionConfig } from 'motion/react';
import { Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { firstMonth, isMonth, monthOf, type AiCostsBoard } from '../../../shared/aiCosts.ts';
import { Button } from '../../components/Button';
import { ModuleTabs } from '../../components/ModuleTabs';
import { MonthSwitch } from '../../components/MonthSwitch';
import { PageHeader } from '../../components/PageHeader';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useModuleTrail } from '../../lib/breadcrumbs';
import { useToast } from '../../lib/toast';
import { Overview } from './Overview';
import { SetupTab } from './SetupTab';

// AI costs (/ai-costs, administrators, 23.12.2026, Paweł): what AI costs the company. First of all a control panel: the
// budget, where the month is heading and what needs attention are at the top; the charts under them say why. The page
// shows what the database has at once and then asks the sources for news. Rules: shared/aiCosts.ts, API: api/_lib/aiCosts.ts.

const API = '/api/admin/users?resource=ai-costs';

export type Change = { action: 'budgets'; budgets: Record<string, number | null> } | { action: 'area'; source: string; ref: string; area: string } | { action: 'tool'; id: number; group: 'ai' | 'infra' | null };

const age = (iso: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};

export default function AiCostsPage() {
  const { trail } = useModuleTrail({ to: '/ai-costs', label: 'AI costs' }, ['/ai-costs/setup']);
  const onOverview = useLocation().pathname.replace(/\/+$/, '') === '/ai-costs';
  const [params, setParams] = useSearchParams();
  const [board, setBoard] = useState<AiCostsBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const started = useRef(false);
  const toast = useToast();

  const sync = async (quiet: boolean) => {
    setSyncing(true);
    try {
      setBoard(await api<AiCostsBoard>(API, { method: 'POST', body: { action: 'sync' } }));
    } catch (e) {
      if (!quiet) toast.error((e as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api<AiCostsBoard>(API)
      .then((data) => {
        setBoard(data);
        if (data.connected.anthropic || data.connected.n8n) void sync(true);
      })
      .catch((e: Error) => setError(e.message));
  });

  const change = async (body: Change, done: string) => {
    try {
      setBoard(await api<AiCostsBoard>(API, { method: 'POST', body }));
      toast.success(done);
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  };

  const today = board?.today ?? new Date().toISOString().slice(0, 10);
  const asked = params.get('month');
  const month = isMonth(asked) && asked >= firstMonth(today) && asked <= monthOf(today) ? asked : monthOf(today);
  const setMonth = (next: string) => setParams(next === monthOf(today) ? {} : { month: next }, { replace: true });
  const fresh = board?.sync.map((s) => s.syncedAt).filter((s) => s !== null).sort().at(-1);
  const connected = Boolean(board && (board.connected.anthropic || board.connected.n8n));

  return (
    <LazyMotion features={domAnimation}>
      <MotionConfig reducedMotion="user">
        <div className="space-y-6">
          <PageHeader
            title="AI costs"
            icon={Gauge}
            trail={trail}
            actions={
              board && (
                <div className="flex flex-wrap items-center gap-2">
                  {onOverview && (
                    <MonthSwitch month={month} onChange={setMonth} min={firstMonth(today)} max={monthOf(today)} today={monthOf(today)} heading />
                  )}
                  {connected && (
                    <Button variant="secondary" className="min-h-11" onClick={() => void sync(false)} disabled={syncing} title={fresh ? `Updated ${age(fresh)}` : undefined}>
                      <RefreshCw size={16} className={syncing ? 'animate-spin motion-reduce:animate-none' : ''} />
                      <span className="sr-only sm:not-sr-only">{syncing ? 'Updating…' : fresh ? `Updated ${age(fresh)}` : 'Refresh'}</span>
                    </Button>
                  )}
                </div>
              )
            }
          >
            Budgets, forecast and every dollar spent on AI at Nutri Partners.
          </PageHeader>
          <ModuleTabs label="AI costs" tabs={[{ to: '/ai-costs', label: 'Overview' }, { to: '/ai-costs/setup', label: 'Budgets and sources' }]} />
          {error ? (
            <ErrorNote>{error}</ErrorNote>
          ) : !board ? (
            <Loading />
          ) : (
            <Routes>
              <Route index element={<Overview board={board} month={month} setMonth={setMonth} />} />
              <Route path="setup" element={<SetupTab key={JSON.stringify(board.budgets)} board={board} change={change} />} />
            </Routes>
          )}
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}
