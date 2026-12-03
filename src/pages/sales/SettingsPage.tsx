import { useState, type FormEvent, type ReactNode } from 'react';
import { Bell, Gauge, Settings2, Target, Users } from 'lucide-react';
import {
  ALERT_TITLES,
  ICT_LEVELS,
  eur,
  monthLabel,
  parseAmount,
  type AlertCode,
  type SalesSettings,
  type SettingsSection,
} from '../../../shared/salesApi.ts';
import { EXAMPLE_TARGET_SHARES, pln, quarterPay, type PayStandard } from '../../../shared/salesPay.ts';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';

// Sales performance → Settings (administrators, owner's request of 3.12.2026): the positions' KPI thresholds and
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

const ACTIVITY_FIELDS = {
  calls_per_day: ['Calls per day', 'Calls / day', ''],
  meetings_in_person: ['Meetings in person per month', 'Meetings in person / month', ''],
  meetings_video: ['Video calls per month', 'Video calls / month', ''],
  active_customers_q: ['Active customers per quarter', 'Active customers / quarter', ''],
  transactions_q: ['Transactions per quarter', 'Transactions / quarter', ''],
} as const;
const PAY_FIELDS = {
  base_salary_pln: ['Base salary', 'Base salary / month', 'PLN'],
  activity_bonus_pln: ['Activity bonus', 'Activity bonus / month', 'PLN'],
  break_even_eur_q: ['Break-even per quarter', 'Break-even / quarter', 'EUR'],
  target_eur_q: ['Target per quarter', 'Target / quarter', 'EUR'],
  commission_pct: ['Commission at or above target', 'Commission at or above target', '%'],
  commission_pct_reduced: ['Commission below target', 'Commission below target', '%'],
} as const;
const LEVEL_FIELDS = { ...ACTIVITY_FIELDS, ...PAY_FIELDS };
type LevelField = keyof typeof LEVEL_FIELDS;
const LEVEL_LABELS = Object.fromEntries(Object.entries(LEVEL_FIELDS).map(([k, v]) => [k, v[0]])) as Record<LevelField, string>;

/** What a quarter pays at 80%, 100% and 120% of the target, as in the owner's sheet (an example, not a trader's pay). */
function PayExample({ draft, rate }: { draft: Draft; rate: number | null }) {
  const level: PayStandard = {
    base_salary_pln: amountOrNull(draft.base_salary_pln),
    activity_bonus_pln: amountOrNull(draft.activity_bonus_pln),
    break_even_eur_q: amountOrNull(draft.break_even_eur_q),
    target_eur_q: amountOrNull(draft.target_eur_q),
    commission_pct: amountOrNull(draft.commission_pct),
    commission_pct_reduced: amountOrNull(draft.commission_pct_reduced),
  };
  const target = level.target_eur_q;
  const rows = target == null ? [] : EXAMPLE_TARGET_SHARES.map((share) => ({ share, result: (target * share) / 100, pay: quarterPay(level, (target * share) / 100, rate) }));
  if (!rows.length || rows.some((r) => r.pay == null)) {
    return <p className="text-xs text-gray-500">Example pay appears once the salary, break-even, target and both commission rates are set.</p>;
  }
  return (
    <div className="-mx-4 overflow-x-auto">
      <table className="min-w-full text-sm" aria-label="Example pay per quarter">
        <thead>
          <tr className="border-b border-gray-100 text-xs text-gray-500">
            <th scope="col" className="px-4 py-2 text-left font-medium">Result (example)</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Commission</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Quarter pay</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">Per month</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ share, result, pay }) => (
            <tr key={share} className="border-b border-gray-50 last:border-0">
              <td className="whitespace-nowrap px-4 py-2 text-gray-900">
                {share}% · {eur(result)}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                {eur(pay!.commissionEur)} <span className="text-gray-500">({pay!.ratePct}%)</span>
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{pln(pay!.totalPln)}</td>
              <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{pln(pay!.monthlyPln)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LevelsCard({ settings, onSaved }: { settings: SalesSettings; onSaved: (s: SalesSettings) => void }) {
  const toast = useToast();
  const initial = () => Object.fromEntries(settings.levels.map((l) => [l.level, Object.fromEntries((Object.keys(LEVEL_FIELDS) as LevelField[]).map((k) => [k, text(l[k])]))])) as Record<string, Draft>;
  const [draft, setDraft] = useState(initial);
  const { saving, save } = useSave(onSaved);
  const changed = JSON.stringify(draft) !== JSON.stringify(initial());
  const rate = settings.general.eur_pln_rate ?? null;
  const submit = () => {
    try {
      const data = settings.levels.map((l) => {
        const values = amounts(draft[l.level], LEVEL_LABELS);
        for (const key of ['commission_pct', 'commission_pct_reduced'] as const) {
          if ((values[key] ?? 0) > 100) throw new Error(`${LEVEL_LABELS[key]} must be between 0 and 100.`);
        }
        return { level: l.level, ...values };
      });
      void save('levels', data, 'Positions saved');
    } catch (e) {
      toast.error('Check the values', (e as Error).message);
    }
  };
  return (
    <SettingsCard
      title="Positions and KPIs"
      icon={<Gauge size={18} className="text-[#CC1F1F]" aria-hidden="true" />}
      intro={
        <>
          Activity is counted per month (calls per working day; meetings: enough in person <em>or</em> enough video calls), customers and transactions per quarter. Pay
          is in PLN per month; the result (sum of margins on sales contracts, purchases do not count), target and break-even in EUR per quarter. Commission = (result − break-even) × the rate: the full rate once the result
          reaches the target, the reduced one below it. It is paid in PLN at {rate == null ? 'the rate set under General' : `${rate} PLN per EUR (General)`}. Empty = not set.
        </>
      }
      onSubmit={submit}
      saving={saving === 'levels'}
      changed={changed}
      onReset={() => setDraft(initial())}
    >
      <div className="space-y-4">
        {settings.levels.map((l) => {
          const d = draft[l.level];
          const field = (key: LevelField) => {
            const [, label, unit] = LEVEL_FIELDS[key];
            return (
              <Input
                key={key}
                id={`level-${l.level}-${key}`}
                label={unit ? `${label} (${unit})` : label}
                inputMode="decimal"
                value={d[key]}
                placeholder="not set"
                onChange={(e) => setDraft({ ...draft, [l.level]: { ...d, [key]: e.target.value } })}
              />
            );
          };
          return (
            <fieldset key={l.level} className="space-y-3 rounded-lg border border-gray-100 p-4">
              <legend className="px-1 text-sm font-semibold text-gray-900">{l.level}</legend>
              <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Activity</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{(Object.keys(ACTIVITY_FIELDS) as LevelField[]).map(field)}</div>
              <p className="pt-1 text-xs font-semibold uppercase tracking-wider text-gray-500">Pay and result</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{(Object.keys(PAY_FIELDS) as LevelField[]).map(field)}</div>
              <PayExample draft={d} rate={rate} />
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
      base_salary_pln: text(t.base_salary_pln),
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
            base_salary_pln: parseAmount(r.base_salary_pln, 'Own base salary'),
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
      intro="Who is in the ranking, their position and from when. Own base salary only if it differs from the position's."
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
            <Select id={`trader-${t.employee_id}-level`} label="Position" value={rows[i].ict_level} onChange={(e) => set(i, { ict_level: e.target.value })}>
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
              label="Own base salary / month (PLN)"
              inputMode="decimal"
              placeholder="as the position"
              value={rows[i].base_salary_pln}
              onChange={(e) => set(i, { base_salary_pln: e.target.value })}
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
    eur_pln_rate: text(settings.general.eur_pln_rate ?? 4.3),
  });
  const [draft, setDraft] = useState(initial);
  const { saving, save } = useSave(onSaved);
  const changed = JSON.stringify(draft) !== JSON.stringify(initial());
  const submit = () => {
    try {
      const seconds = parseAmount(draft.min_call_seconds, 'Minimum call length');
      if (seconds == null || seconds > 3600) throw new Error('Minimum call length must be 0–3600 seconds.');
      const rate = parseAmount(draft.eur_pln_rate, 'EUR to PLN rate');
      if (rate == null || rate <= 0 || rate > 100) throw new Error('EUR to PLN rate must be between 0 and 100.');
      void save('general', { ...draft, min_call_seconds: Math.round(seconds), eur_pln_rate: rate }, 'Settings saved');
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
      <div className="max-w-xs">
        <Input
          id="eur-pln-rate"
          label="EUR to PLN rate for commission"
          inputMode="decimal"
          value={draft.eur_pln_rate}
          onChange={(e) => setDraft({ ...draft, eur_pln_rate: e.target.value })}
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
