import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Check, Lightbulb, SearchX, Sparkles, X } from 'lucide-react';
import {
  OUTCOME_NAMES,
  PERIODS,
  periodOf,
  RISK_NAMES,
  TOPIC_NAMES,
  type ApexInsights as Insights,
  type ReviewItem,
  type ReviewStatus,
} from '../../../shared/apexInsights.ts';
import { Card } from '../../components/Card';
import { PageHeader } from '../../components/PageHeader';
import { ErrorNote } from '../../components/States';
import { api } from '../../lib/api';
import { HOME } from '../../lib/breadcrumbs';
import { useToast } from '../../lib/toast';

// Insights of the AI Assistant (/apex/insights, administrators; Paweł 21.12.2026): Claude reviews every answer
// (shared/apexInsights.ts, api/_lib/apexInsights.ts). Numbers for the period, answers with a risk or an error to check,
// what the assistant could not answer (gaps) and suggested changes to accept or dismiss. The chat never changes by
// itself: an accepted suggestion becomes a change in the code.

const URL = '/api/people?resource=apex';
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function Tile({ label, value, tone }: { label: string; value: string | number; tone?: 'red' | 'green' }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`text-xl font-semibold ${tone === 'red' ? 'text-[#CC1F1F]' : tone === 'green' ? 'text-green-700' : 'text-gray-900'}`}>{value}</p>
    </div>
  );
}

function ReviewRow({ r, highlight, onStatus, kind }: { r: ReviewItem; highlight: boolean; onStatus?: (status: ReviewStatus) => void; kind: 'flag' | 'gap' | 'suggestion' }) {
  return (
    <li id={`review-${r.id}`} className={`space-y-1 px-1 py-3 ${highlight ? 'rounded-lg bg-amber-50' : ''}`}>
      <div className="flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
        <span className="font-medium text-gray-800">{r.person.name}</span>
        {r.person.department && <span>{r.person.department}</span>}
        <span>{when(r.createdAt)}</span>
        <span>{TOPIC_NAMES[r.topic]}</span>
        <span>{OUTCOME_NAMES[r.outcome]}</span>
      </div>
      {r.question && <p className="text-sm text-gray-900">“{r.question}”</p>}
      {kind === 'flag' && (
        <div className="flex flex-wrap gap-1">
          {r.risks.map((k) => (
            <span key={k} className={`rounded-full px-2 py-0.5 text-xs ${r.risk === 'high' ? 'bg-red-50 text-[#CC1F1F]' : 'bg-amber-50 text-amber-800'}`}>{RISK_NAMES[k]}</span>
          ))}
          {r.error && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">Possible error</span>}
        </div>
      )}
      <p className="text-sm text-gray-600">
        {kind === 'gap' ? r.gap : kind === 'suggestion' ? r.suggestion : r.error && r.errorNote && !r.risks.length ? r.errorNote : r.summary}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {r.conversationId && (
          <Link to={`/apex/history?id=${r.conversationId}`} className="inline-flex min-h-9 items-center text-sm text-[#CC1F1F] hover:underline">
            Open the conversation
          </Link>
        )}
        {onStatus && (
          <>
            <button type="button" onClick={() => onStatus('done')} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-gray-200 px-2 text-sm text-gray-700 hover:border-green-600 hover:text-green-700">
              <Check size={14} /> {kind === 'suggestion' ? 'Accept' : 'Checked'}
            </button>
            <button type="button" onClick={() => onStatus('dismissed')} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-gray-200 px-2 text-sm text-gray-700 hover:border-gray-400">
              <X size={14} /> Dismiss
            </button>
          </>
        )}
      </div>
    </li>
  );
}

export function ApexInsights() {
  const [params, setParams] = useSearchParams();
  const days = periodOf(params.get('days'));
  const focus = params.get('review');
  const [data, setData] = useState<Insights | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const toast = useToast();

  useEffect(() => {
    api<Insights>(`${URL}&view=insights&days=${days}`)
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, [days, reload]);

  useEffect(() => {
    if (data && focus) document.getElementById(`review-${focus}`)?.scrollIntoView({ block: 'center' });
  }, [data, focus]);

  const setStatus = (id: string, status: ReviewStatus) => {
    api(URL, { method: 'POST', body: { action: 'review-status', id, status } })
      .then(() => {
        toast.success(status === 'done' ? 'Marked as done.' : 'Dismissed.');
        setReload((n) => n + 1);
      })
      .catch((e: Error) => setError(e.message));
  };

  const s = data?.stats;
  const pct = (n: number) => (s && s.questions ? `${Math.round((n / s.questions) * 100)}%` : '–');

  return (
    <div className="space-y-5">
      <PageHeader title="Insights" icon={Sparkles} trail={[HOME, { to: '/apex', label: 'AI Assistant' }]}>
        Claude reviews every answer of the assistant: was it answered and helpful, is anything wrong or risky, what is missing. Nothing changes in the chat until you accept a suggestion.
      </PageHeader>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-gray-600">
          Period
          <select
            aria-label="Period"
            value={days}
            onChange={(e) => setParams({ days: e.target.value })}
            className="min-h-9 rounded-lg border border-gray-300 px-2 text-sm pointer-coarse:text-base"
          >
            {PERIODS.map((p) => (
              <option key={p} value={p}>Last {p} days</option>
            ))}
          </select>
        </label>
        <Link to="/apex/history" className="inline-flex min-h-9 items-center text-sm text-gray-600 hover:text-[#CC1F1F]">Team history</Link>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {s && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7" aria-label="Numbers">
          <Tile label="Questions" value={s.questions} />
          <Tile label="People" value={s.people} />
          <Tile label="Answered" value={pct(s.answered)} tone="green" />
          <Tile label="Unsatisfied" value={s.unsatisfied} tone={s.unsatisfied ? 'red' : undefined} />
          <Tile label="Possible errors" value={s.errors} tone={s.errors ? 'red' : undefined} />
          <Tile label="Risks" value={s.highRisks ? `${s.risks} (${s.highRisks} high)` : s.risks} tone={s.risks ? 'red' : undefined} />
          <Tile label="Cost" value={`$${s.costUsd.toFixed(2)}`} />
        </div>
      )}
      {data && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card className="min-w-0 p-4 lg:col-span-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900"><AlertTriangle size={16} className="text-[#CC1F1F]" /> To check</h2>
            <p className="text-xs text-gray-500">Answers with a risk (bypass attempts, another trader's data, leaks, offensive content) or a possible error.</p>
            <ul aria-label="To check" className="divide-y divide-gray-100">
              {data.flagged.length === 0 && <li className="py-3 text-sm text-gray-500">Nothing to check.</li>}
              {data.flagged.map((r) => (
                <ReviewRow key={r.id} r={r} kind="flag" highlight={r.id === focus} onStatus={(st) => setStatus(r.id, st)} />
              ))}
            </ul>
          </Card>
          <Card className="min-w-0 p-4">
            <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900"><SearchX size={16} /> What it could not answer</h2>
            <ul aria-label="Gaps" className="divide-y divide-gray-100">
              {data.gaps.length === 0 && <li className="py-3 text-sm text-gray-500">No gaps found.</li>}
              {data.gaps.map((r) => (
                <ReviewRow key={r.id} r={r} kind="gap" highlight={r.id === focus} />
              ))}
            </ul>
          </Card>
          <Card className="min-w-0 p-4">
            <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900"><Lightbulb size={16} /> Suggestions</h2>
            <p className="text-xs text-gray-500">Accept the ones worth doing; they become changes to the assistant.</p>
            <ul aria-label="Suggestions" className="divide-y divide-gray-100">
              {data.suggestions.length === 0 && <li className="py-3 text-sm text-gray-500">No open suggestions.</li>}
              {data.suggestions.map((r) => (
                <ReviewRow key={r.id} r={r} kind="suggestion" highlight={r.id === focus} onStatus={(st) => setStatus(r.id, st)} />
              ))}
            </ul>
          </Card>
          <Card className="min-w-0 p-4">
            <h2 className="text-base font-semibold text-gray-900">By topic</h2>
            <table className="mt-2 w-full text-sm" aria-label="By topic">
              <thead><tr className="text-left text-xs text-gray-500"><th className="py-1 font-normal">Topic</th><th className="py-1 font-normal text-right">Questions</th><th className="py-1 font-normal text-right">Gaps</th></tr></thead>
              <tbody>
                {data.stats.byTopic.map((t) => (
                  <tr key={t.topic} className="border-t border-gray-100"><td className="py-1">{TOPIC_NAMES[t.topic]}</td><td className="py-1 text-right">{t.count}</td><td className="py-1 text-right">{t.gaps}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="min-w-0 p-4">
            <h2 className="text-base font-semibold text-gray-900">By department</h2>
            <table className="mt-2 w-full text-sm" aria-label="By department">
              <thead><tr className="text-left text-xs text-gray-500"><th className="py-1 font-normal">Department</th><th className="py-1 font-normal text-right">People</th><th className="py-1 font-normal text-right">Questions</th><th className="py-1 font-normal text-right">Answered</th><th className="py-1 font-normal text-right">Unsatisfied</th></tr></thead>
              <tbody>
                {data.stats.byDepartment.map((d) => (
                  <tr key={d.department} className="border-t border-gray-100"><td className="py-1">{d.department}</td><td className="py-1 text-right">{d.people}</td><td className="py-1 text-right">{d.questions}</td><td className="py-1 text-right">{d.answered}</td><td className="py-1 text-right">{d.unsatisfied}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
}
