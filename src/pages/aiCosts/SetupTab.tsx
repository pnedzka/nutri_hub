import { formatDayTime } from '../../../shared/format.ts';
import { useState, type FormEvent } from 'react';
import { CheckCircle2, CircleAlert, CircleDashed, ExternalLink } from 'lucide-react';
import { API_AREAS, AREA_COLORS, AREA_NAMES, AREAS, areaName, monthOf, monthView, toolLabel, usd, type AiCostsBoard, type BudgetArea } from '../../../shared/aiCosts.ts';
import { Button } from '../../components/Button';
import type { Change } from './AiCostsPage';
import { ChartCard } from './charts';

// Budgets and sources: the limits that alerts watch, which area each Claude API key belongs to and which tools count.

const field = 'min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#CC1F1F]/30';

function Budgets({ board, change }: { board: AiCostsBoard; change: (body: Change, done: string) => Promise<boolean> }) {
  const areas: BudgetArea[] = ['total', ...AREAS];
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(areas.map((a) => [a, board.budgets[a] ? String(board.budgets[a]) : ''])));
  const [saving, setSaving] = useState(false);
  const view = monthView(board, monthOf(board.today), board.today);
  const amount = (text: string) => (text.trim() === '' ? null : Number(text.replace(/[\s,$]/g, '')));
  const changed = Object.fromEntries(areas.filter((a) => amount(values[a]) !== (board.budgets[a] ?? null)).map((a) => [a, amount(values[a])]));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await change({ action: 'budgets', budgets: changed }, 'Budgets saved.');
    setSaving(false);
  };
  return (
    <ChartCard title="Monthly budgets" note="Administrators get a bell notification and an e-mail at 50, 80 and 100%, when the forecast goes over the limit and on an unusually expensive day.">
      <form onSubmit={save}>
        <ul className="divide-y divide-gray-100">
          {areas.map((a) => {
            const now = a === 'total' ? view : view.areas.find((x) => x.area === a)!;
            return (
              <li key={a} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                {a !== 'total' && <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: AREA_COLORS[a] }} aria-hidden="true" />}
                <label htmlFor={`budget-${a}`} className={`min-w-0 flex-1 text-sm text-gray-900 ${a === 'total' ? 'font-semibold' : ''}`}>
                  {areaName(a)}
                  <span className="block text-xs font-normal text-gray-500">Forecast this month: {usd(now.forecast)}</span>
                </label>
                <span className="relative">
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-500" aria-hidden="true">USD</span>
                  <input id={`budget-${a}`} inputMode="decimal" autoComplete="off" placeholder="No limit" value={values[a]} onChange={(e) => setValues({ ...values, [a]: e.target.value })} className={`${field} w-36 pr-12`} />
                </span>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 flex justify-end">
          <Button type="submit" className="min-h-11" disabled={!Object.keys(changed).length} isLoading={saving}>
            Save budgets
          </Button>
        </div>
      </form>
      <p className="mt-4 text-sm text-gray-600">
        These budgets warn, they do not stop anything. A hard stop for the Claude API is in the{' '}
        <a href="https://platform.claude.com/settings/limits" target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1">
          Claude Console limits <ExternalLink size={13} />
        </a>
        .
      </p>
    </ChartCard>
  );
}

function Connections({ board }: { board: AiCostsBoard }) {
  const rows = [
    { source: 'anthropic' as const, name: 'Claude Console', what: 'Official cost of every API key and model.', missing: 'Needs ANTHROPIC_ADMIN_KEY in Vercel.' },
    { source: 'n8n' as const, name: 'n8n', what: 'Cost of every workflow, from its executions.', missing: 'Read by the production Intranet only.' },
  ];
  return (
    <ChartCard title="Connections">
      <ul className="space-y-4 text-sm">
        {rows.map(({ source, name, what, missing }) => {
          const s = board.sync.find((x) => x.source === source);
          const [Icon, color, state] = s?.error
            ? ([CircleAlert, 'text-red-700', s.error] as const)
            : s?.syncedAt
              ? ([CheckCircle2, 'text-green-700', `Read ${formatDayTime(s.syncedAt)}.${s.dataUntil ? ` Data until ${formatDayTime(s.dataUntil)}.` : ' Still reading older executions.'}`] as const)
              : ([CircleDashed, 'text-gray-500', board.connected[source] ? 'Not read yet.' : missing] as const);
          return (
            <li key={source} className="flex items-start gap-3">
              <Icon size={18} className={`mt-px shrink-0 ${color}`} aria-hidden="true" />
              <span className="min-w-0">
                <b className="block font-medium text-gray-900">{name}</b>
                <span className="block text-gray-600">{what}</span>
                <span className="block text-gray-500">{state}</span>
              </span>
            </li>
          );
        })}
        <li className="flex items-start gap-3">
          <CheckCircle2 size={18} className="mt-px shrink-0 text-green-700" aria-hidden="true" />
          <span className="min-w-0">
            <b className="block font-medium text-gray-900">Intranet and Tool invoices</b>
            <span className="block text-gray-600">AI functions of the Intranet report every call; subscriptions come with their invoices.</span>
          </span>
        </li>
      </ul>
    </ChartCard>
  );
}

function Keys({ board, change }: { board: AiCostsBoard; change: (body: Change, done: string) => Promise<boolean> }) {
  const keys = board.sources.filter((s) => s.source === 'anthropic');
  const spent = new Map<string, number>();
  for (const row of board.usage) spent.set(row.ref, (spent.get(row.ref) ?? 0) + row.cost);
  return (
    <ChartCard title="Claude API keys" note="Which area pays for each key. New keys are placed by their name.">
      {keys.length === 0 ? (
        <p className="text-sm text-gray-500">The keys appear here once the Claude Console is connected.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {keys.sort((a, b) => (spent.get(b.ref) ?? 0) - (spent.get(a.ref) ?? 0)).map((k) => (
            <li key={k.ref} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className="min-w-40 flex-1 text-sm text-gray-900 [overflow-wrap:anywhere]">
                {k.name}
                <span className="block text-xs text-gray-500">{usd(spent.get(k.ref) ?? 0)} in six months</span>
              </span>
              <select aria-label={`Area of ${k.name}`} value={k.area} onChange={(e) => void change({ action: 'area', source: k.source, ref: k.ref, area: e.target.value }, `${k.name} assigned.`)} className={field}>
                {API_AREAS.map((a) => <option key={a} value={a}>{AREA_NAMES[a]}</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}

function Tools({ board, change }: { board: AiCostsBoard; change: (body: Change, done: string) => Promise<boolean> }) {
  return (
    <ChartCard title="Tools" note="Which tools from Tool invoices count as AI spending.">
      <ul className="divide-y divide-gray-100">
        {board.tools.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <span className={`min-w-32 flex-1 text-sm ${t.active ? 'text-gray-900' : 'text-gray-500'}`}>{toolLabel(t)}{t.active ? '' : ' (no longer used)'}</span>
            <select aria-label={`${toolLabel(t)} counts as`} value={t.group ?? ''} onChange={(e) => void change({ action: 'tool', id: t.id, group: (e.target.value || null) as 'ai' | 'infra' | null }, `${toolLabel(t)} saved.`)} className={field}>
              <option value="">Not counted</option>
              <option value="ai">{AREA_NAMES.subscriptions}</option>
              <option value="infra">{AREA_NAMES.infrastructure}</option>
            </select>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

export function SetupTab(props: { board: AiCostsBoard; change: (body: Change, done: string) => Promise<boolean> }) {
  return (
    <div className="grid min-w-0 items-start gap-6 lg:grid-cols-2">
      <div className="min-w-0 space-y-6">
        <Budgets {...props} />
        <Connections board={props.board} />
      </div>
      <div className="min-w-0 space-y-6">
        <Keys {...props} />
        <Tools {...props} />
      </div>
    </div>
  );
}
