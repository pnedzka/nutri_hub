import { useState, type FormEvent, type ReactNode } from 'react';
import { Bell, Gauge, Settings2, Target, Users } from 'lucide-react';
import {
  ALERT_TITLES,
  ICT_LEVELS,
  eur,
  monthLabel,
  parseAmount,
  zeroLevel,
  type AlertCode,
  type SalesSettings,
  type SettingsSection,
} from '../../../shared/salesApi.ts';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';

// Sales performance → Settings (administrators, owner's request of 3.12.2026): the ICT levels' KPI thresholds and
// break-even, each trader's level and place in the ranking, monthly targets, alert thresholds and general settings.
// Saved in the central database (dashboard_api.sales_settings_save), which dev and production share.

export const SETTINGS_API = '/api/admin/users?resource=sales&view=settings';
const SAVE_API = '/api/admin/users?resource=sales';

type Draft = Record<string, string>;
const text = (v: number | null | undefined) => (v == null ? '' : String(v));

/** A typed amount for a live sum or preview; a wrong value counts as empty (saving shows the error). */
function amountOrNull(value: string): number | null {
  try {
    return parseAmount(value, 'Value');
  } catch {
    return null;
  }
}

function SettingsCard({
  title,
  icon,
  intro,
  onSubmit,
  saving,
  changed,
  onReset,
  children,
}: {
  title: string;
  icon: ReactNode;
  intro?: ReactNode;
  onSubmit: () => void;
  saving: boolean;
  changed: boolean;
  onReset: () => void;
  children: ReactNode;
}) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <Card className="min-w-0">
      <form onSubmit={submit} aria-label={title}>
        <CardHeader className="flex items-center gap-2">
          {icon}
          <h2 className="font-semibold text-gray-900">{title}</h2>
        </CardHeader>
        <CardBody className="space-y-4">
          {intro && <p className="text-sm text-gray-600">{intro}</p>}
          {children}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" isLoading={saving} disabled={!changed}>
              Save
            </Button>
            {changed && (
              <Button type="button" variant="ghost" onClick={onReset} disabled={saving}>
                Cancel
              </Button>
            )}
          </div>
        </CardBody>
      </form>
    </Card>
  );
}

/** Saves one section; returns the new settings or null after an error (shown as a toast). */
function useSave(onSaved: (s: SalesSettings) => void) {
  const toast = useToast();
  const [saving, setSaving] = useState<SettingsSection | null>(null);
  const save = async (section: SettingsSection, data: unknown, done: string) => {
    setSaving(section);
    try {
      const settings = await api<SalesSettings>(SAVE_API, { method: 'POST', body: { section, data } });
      onSaved(settings);
      toast.success(done);
      return true;
    } catch (e) {
      toast.error('Could not save', (e as Error).message);
      return false;
    } finally {
      setSaving(null);
    }
  };
  return { saving, save };
}

/** Reads the fields of a draft as numbers; a wrong value throws with a message for the person. */
function amounts<K extends string>(draft: Draft, fields: Record<K, string>): Record<K, number | null> {
  const out = {} as Record<K, number | null>;
  for (const [key, label] of Object.entries(fields) as [K, string][]) out[key] = parseAmount(draft[key] ?? '', label);
  return out;
}

const LEVEL_FIELDS = {
  calls_target: 'Calls per month',
  meetings_target: 'Meetings per month',
  salary_cost_eur_q: 'Salary per quarter',
  org_cost_eur_q: 'Running costs per quarter',
  activity_bonus_eur: 'Activity bonus',
} as const;
type LevelField = keyof typeof LEVEL_FIELDS;

function LevelsCard({ settings, onSaved }: { settings: SalesSettings; onSaved: (s: SalesSettings) => void }) {
  const toast = useToast();
  const initial = () => Object.fromEntries(settings.levels.map((l) => [l.level, Object.fromEntries((Object.keys(LEVEL_FIELDS) as LevelField[]).map((k) => [k, text(l[k])]))])) as Record<string, Draft>;
  const [draft, setDraft] = useState(initial);
  const { saving, save } = useSave(onSaved);
  const changed = JSON.stringify(draft) !== JSON.stringify(initial());
  const submit = () => {
    try {
      const data = settings.levels.map((l) => ({ level: l.level, ...amounts(draft[l.level], LEVEL_FIELDS) }));
      void save('levels', data, 'ICT levels saved');
    } catch (e) {
      toast.error('Check the values', (e as Error).message);
    }
  };
  return (
    <SettingsCard
      title="ICT levels and KPIs"
      icon={<Gauge size={18} className="text-[#CC1F1F]" aria-hidden="true" />}
      intro="Calls and meetings are counted per month: a trader who reaches both gets the activity bonus on top of the quarterly bonus. The break-even (level zero) is per quarter: salary plus running costs of the organisation. Empty = not set."
      onSubmit={submit}
      saving={saving === 'levels'}
      changed={changed}
      onReset={() => setDraft(initial())}
    >
      <div className="space-y-4">
        {settings.levels.map((l) => {
          const d = draft[l.level];
          const zero = zeroLevel(amountOrNull(d.salary_cost_eur_q), amountOrNull(d.org_cost_eur_q));
          const field = (key: LevelField, label: string, suffix?: string) => (
            <Input
              id={`level-${l.level}-${key}`}
              label={suffix ? `${label} (${suffix})` : label}
              inputMode="decimal"
              value={d[key]}
              placeholder="not set"
              onChange={(e) => setDraft({ ...draft, [l.level]: { ...d, [key]: e.target.value } })}
            />
          );
          return (
            <fieldset key={l.level} className="rounded-lg border border-gray-100 p-4">
              <legend className="px-1 text-sm font-semibold text-gray-900">{l.level}</legend>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {field('calls_target', 'Calls / month')}
                {field('meetings_target', 'Meetings / month')}
                {field('activity_bonus_eur', 'Activity bonus', 'EUR')}
                {field('salary_cost_eur_q', 'Salary / quarter', 'EUR')}
                {field('org_cost_eur_q', 'Running costs / quarter', 'EUR')}
                <div className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Break-even / quarter</span>
                  <p className="flex min-h-11 items-center text-sm font-medium text-gray-900 tabular-nums">{zero == null ? <span className="text-gray-400">salary + costs</span> : eur(zero)}</p>
                </div>
              </div>
            </fieldset>
          );
        })}
      </div>
    </SettingsCard>
  );
}

function TradersCard({ settings, onSaved }: { settings: SalesSettings; onSaved: (s: SalesSettings) => void }) {
  const toast = useToast();
  const initial = () =>
    settings.traders.map((t) => ({
      employee_id: t.employee_id,
      in_ranking: t.in_ranking,
      ict_level: t.ict_level ?? '',
      level_since: t.level_since ?? '',
      salary_cost_eur_q: text(t.salary_cost_eur_q),
    }));
  const [rows, setRows] = useState(initial);
  const { saving, save } = useSave(onSaved);
  const changed = JSON.stringify(rows) !== JSON.stringify(initial());
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const submit = () => {
    try {
      const before = initial();
      const data = rows
        .filter((r, i) => JSON.stringify(r) !== JSON.stringify(before[i]))
        .map((r) => {
          const old = before.find((b) => b.employee_id === r.employee_id);
          return {
            employee_id: r.employee_id,
            in_ranking: r.in_ranking,
            ict_level: r.ict_level || null,
            // A new level without a date starts today (the database sets it).
            level_since: r.ict_level !== old?.ict_level && r.level_since === old?.level_since ? null : r.level_since || null,
            salary_cost_eur_q: parseAmount(r.salary_cost_eur_q, 'Salary per quarter'),
          };
        });
      void save('traders', data, 'Traders saved');
    } catch (e) {
      toast.error('Check the values', (e as Error).message);
    }
  };
  return (
    <SettingsCard
      title="Traders"
      icon={<Users size={18} className="text-[#CC1F1F]" aria-hidden="true" />}
      intro="Who is in the ranking, their ICT level and from when. Salary per quarter only if it differs from the level's."
      onSubmit={submit}
      saving={saving === 'traders'}
      changed={changed}
      onReset={() => setRows(initial())}
    >
      <ul className="divide-y divide-gray-100">
        {settings.traders.map((t, i) => (
          <li key={t.employee_id} className="grid gap-3 py-3 sm:grid-cols-2 lg:grid-cols-[minmax(10rem,1.3fr)_auto_minmax(9rem,1fr)_minmax(9rem,1fr)_minmax(9rem,1fr)] lg:items-end">
            <div className="min-w-0">
              <p className="font-medium text-gray-900">
                {t.full_name}
                {!t.active && <span className="ml-2 text-xs font-normal text-gray-500">(inactive)</span>}
              </p>
              <p className="truncate text-xs text-gray-500">{t.email}</p>
            </div>
            <label className="inline-flex min-h-11 items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={rows[i].in_ranking} onChange={(e) => set(i, { in_ranking: e.target.checked })} />
              In the ranking
            </label>
            <Select id={`trader-${t.employee_id}-level`} label="ICT level" value={rows[i].ict_level} onChange={(e) => set(i, { ict_level: e.target.value })}>
              <option value="">Not set</option>
              {ICT_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
            <Input id={`trader-${t.employee_id}-since`} label="Level since" type="date" value={rows[i].level_since} onChange={(e) => set(i, { level_since: e.target.value })} />
            <Input
              id={`trader-${t.employee_id}-salary`}
              label="Own salary / quarter (EUR)"
              inputMode="decimal"
              placeholder="as the level"
              value={rows[i].salary_cost_eur_q}
              onChange={(e) => set(i, { salary_cost_eur_q: e.target.value })}
            />
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
}

function TargetsCard({ settings, onSaved }: { settings: SalesSettings; onSaved: (s: SalesSettings) => void }) {
  const toast = useToast();
  const thisMonth = settings.months[1] ?? settings.months[0];
  const [month, setMonth] = useState(thisMonth);
  const people = settings.traders.filter((t) => t.in_ranking);
  const initial = (m: string) =>
    Object.fromEntries(people.map((p) => [String(p.employee_id), text(settings.targets.find((g) => g.employee_id === p.employee_id && g.month === m)?.target_eur)])) as Draft;
  const [draft, setDraft] = useState(() => initial(thisMonth));
  const { saving, save } = useSave(onSaved);
  const changed = JSON.stringify(draft) !== JSON.stringify(initial(month));
  const total = Object.values(draft).reduce((sum, v) => sum + (amountOrNull(v) ?? 0), 0);
  const submit = () => {
    try {
      const targets = people.map((p) => ({ employee_id: p.employee_id, target_eur: parseAmount(draft[String(p.employee_id)], `Target of ${p.full_name}`) }));
      void save('targets', { month, targets }, `Targets for ${monthLabel(month, true)} saved`);
    } catch (e) {
      toast.error('Check the values', (e as Error).message);
    }
  };
  return (
    <SettingsCard
      title="Monthly targets"
      icon={<Target size={18} className="text-[#CC1F1F]" aria-hidden="true" />}
      intro="Sales target in EUR per trader in the ranking (set by the board and the sales director). Empty = no target."
      onSubmit={submit}
      saving={saving === 'targets'}
      changed={changed}
      onReset={() => setDraft(initial(month))}
    >
      <div className="max-w-xs">
        <Select
          id="targets-month"
          label="Month"
          value={month}
          onChange={(e) => {
            setMonth(e.target.value);
            setDraft(initial(e.target.value));
          }}
        >
          {settings.months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m, true)}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {people.map((p) => (
          <Input
            key={p.employee_id}
            id={`target-${p.employee_id}`}
            label={p.full_name}
            inputMode="decimal"
            placeholder="no target"
            value={draft[String(p.employee_id)] ?? ''}
            onChange={(e) => setDraft({ ...draft, [String(p.employee_id)]: e.target.value })}
          />
        ))}
      </div>
      <p className="text-sm text-gray-600">
        Team target for {monthLabel(month, true)}: <span className="font-medium text-gray-900 tabular-nums">{total ? eur(total) : 'not set'}</span>
      </p>
    </SettingsCard>
  );
}

const ALERT_UNITS: Record<string, string> = { drop_30d: '% drop', client_share: '% of the value', no_contract: 'days', complaints: 'e-mails' };

function AlertsCard({ settings, onSaved }: { settings: SalesSettings; onSaved: (s: SalesSettings) => void }) {
  const toast = useToast();
  const initial = () => settings.alerts.map((a) => ({ code: a.code, threshold: text(a.threshold), is_active: a.is_active }));
  const [rows, setRows] = useState(initial);
  const { saving, save } = useSave(onSaved);
  const changed = JSON.stringify(rows) !== JSON.stringify(initial());
  const submit = () => {
    try {
      const data = rows.map((r) => {
        const threshold = parseAmount(r.threshold, `Threshold of "${ALERT_TITLES[r.code as AlertCode] ?? r.code}"`);
        if (threshold == null) throw new Error('Every alert needs a threshold.');
        return { code: r.code, threshold, is_active: r.is_active };
      });
      void save('alerts', data, 'Alerts saved');
    } catch (e) {
      toast.error('Check the values', (e as Error).message);
    }
  };
  return (
    <SettingsCard
      title="Alerts"
      icon={<Bell size={18} className="text-[#CC1F1F]" aria-hidden="true" />}
      intro="When an alert shows on the board's screen."
      onSubmit={submit}
      saving={saving === 'alerts'}
      changed={changed}
      onReset={() => setRows(initial())}
    >
      <ul className="divide-y divide-gray-100">
        {rows.map((r, i) => (
          <li key={r.code} className="grid gap-3 py-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
            <p className="font-medium text-gray-900 sm:pb-3">{ALERT_TITLES[r.code as AlertCode] ?? r.code}</p>
            <Input
              id={`alert-${r.code}`}
              label={`Threshold (${ALERT_UNITS[r.code] ?? ''})`}
              inputMode="decimal"
              value={r.threshold}
              onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, threshold: e.target.value } : x)))}
            />
            <label className="inline-flex min-h-11 items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={r.is_active} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, is_active: e.target.checked } : x)))} />
              On
            </label>
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
}

function GeneralCard({ settings, onSaved }: { settings: SalesSettings; onSaved: (s: SalesSettings) => void }) {
  const toast = useToast();
  const initial = () => ({
    auto_publish_trader_comment: Boolean(settings.general.auto_publish_trader_comment),
    meetings_individual_only: settings.general.meetings_individual_only !== false,
    min_call_seconds: text(settings.general.min_call_seconds ?? 40),
  });
  const [draft, setDraft] = useState(initial);
  const { saving, save } = useSave(onSaved);
  const changed = JSON.stringify(draft) !== JSON.stringify(initial());
  const submit = () => {
    try {
      const seconds = parseAmount(draft.min_call_seconds, 'Minimum call length');
      if (seconds == null || seconds > 3600) throw new Error('Minimum call length must be 0–3600 seconds.');
      void save('general', { ...draft, min_call_seconds: Math.round(seconds) }, 'Settings saved');
    } catch (e) {
      toast.error('Check the values', (e as Error).message);
    }
  };
  const check = (key: 'auto_publish_trader_comment' | 'meetings_individual_only', label: string, hint: string) => (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[#CC1F1F]" checked={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
      <span>
        <span className="font-medium text-gray-900">{label}</span>
        <span className="block text-gray-500">{hint}</span>
      </span>
    </label>
  );
  return (
    <SettingsCard
      title="General"
      icon={<Settings2 size={18} className="text-[#CC1F1F]" aria-hidden="true" />}
      onSubmit={submit}
      saving={saving === 'general'}
      changed={changed}
      onReset={() => setDraft(initial())}
    >
      {check(
        'auto_publish_trader_comment',
        "Publish the trader's monthly comment automatically",
        'Phase 2. Off: the board approves each AI comment before the trader sees it.',
      )}
      {check('meetings_individual_only', 'Count only one-to-one meetings', 'Meetings at trade fairs do not count as client meetings.')}
      <div className="max-w-xs">
        <Input
          id="min-call-seconds"
          label="Shortest call that counts (seconds)"
          inputMode="numeric"
          value={draft.min_call_seconds}
          onChange={(e) => setDraft({ ...draft, min_call_seconds: e.target.value })}
        />
      </div>
      <p className="text-xs text-gray-500">The call length can be applied once the phone module reads single calls; the T-Mobile invoice gives only totals.</p>
    </SettingsCard>
  );
}

export function SettingsPage() {
  const { data, error } = useApi<SalesSettings>(SETTINGS_API);
  const [settings, setSettings] = useState<SalesSettings | null>(null);
  const current = settings ?? data;
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!current) return <Loading />;
  // A card starts again from what the server saved for it; the other cards keep what is being typed.
  const key = (part: unknown) => JSON.stringify(part);
  return (
    <div className="space-y-6">
      <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        One central database serves dev and production: what you save here applies everywhere at once.
      </p>
      <LevelsCard key={key(current.levels)} settings={current} onSaved={setSettings} />
      <TradersCard key={key(current.traders)} settings={current} onSaved={setSettings} />
      <TargetsCard key={key(current.targets)} settings={current} onSaved={setSettings} />
      <AlertsCard key={key(current.alerts)} settings={current} onSaved={setSettings} />
      <GeneralCard key={key(current.general)} settings={current} onSaved={setSettings} />
    </div>
  );
}
