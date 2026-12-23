import { useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card, CardBody } from '../../components/Card';
import { Link } from 'react-router-dom';
import { Input } from '../../components/Input';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { formatDays } from '../../../shared/leave';
import type { EmployeeRow, EmployeeSettingsUpdate, EmployeesResponse } from '../../../shared/leaveApi';
import { BalanceSummary } from './MyLeave';
import { Empty, ErrorNote, Loading } from './ui';
import { useApi } from './useApi';

function EditForm({
  row,
  year,
  nextYear,
  onSaved,
  onCancel,
}: {
  row: EmployeeRow;
  year: number;
  nextYear: number | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [annualDays, setAnnualDays] = useState(String(row.settings.annualDays));
  const [allowance, setAllowance] = useState(String(row.balance.allowance));
  const [nextAllowance, setNextAllowance] = useState(String(row.nextAllowance ?? row.settings.annualDays));
  const [startYear, setStartYear] = useState(String(row.settings.startYear));
  const [carriedOver, setCarriedOver] = useState(String(row.settings.carriedOver));
  const [approvesTrips, setApprovesTrips] = useState(row.approvesTrips);
  const [noApproval, setNoApproval] = useState(row.noApproval);
  const isAdmin = useAuth((s) => s.user?.role === 'admin');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: EmployeeSettingsUpdate = {
        userId: row.person.id,
        annualDays: Number(annualDays),
        allowance: Number(allowance),
        startYear: Number(startYear),
        carriedOver: Number(carriedOver),
        ...(nextYear !== null ? { nextAllowance: Number(nextAllowance) } : {}),
        approvesTrips,
        ...(isAdmin ? { noApproval } : {}),
      };
      await api('/api/leave/employees', { method: 'PUT', body });
      toast.success('Saved', row.person.name);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const number = { type: 'number', min: 0, step: 0.5, required: true, inputMode: 'decimal' as const };
  return (
    <form onSubmit={submit} className="mt-4 space-y-4 border-t border-gray-100 pt-4">
      <p className="text-sm text-gray-600">
        Manager: {row.manager?.name ?? 'none (administrators approve)'}.{' '}
        <Link to={`/users/${row.person.id}`} className="font-medium text-[#CC1F1F] hover:underline">
          Change in User management
        </Link>
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input id={`annual-${row.person.id}`} label="Days a year" max={60} {...number} value={annualDays} onChange={(e) => setAnnualDays(e.target.value)} />
        <Input id={`allowance-${row.person.id}`} label={`Days for ${year}`} max={60} {...number} value={allowance} onChange={(e) => setAllowance(e.target.value)} />
        {nextYear !== null && (
          <Input
            id={`next-${row.person.id}`}
            label={`Days for ${nextYear}`}
            max={60}
            {...number}
            value={nextAllowance}
            onChange={(e) => setNextAllowance(e.target.value)}
          />
        )}
      </div>
      <p className="text-xs text-gray-500">
        “Days a year” is used for each new year{nextYear !== null && `, unless the days for ${nextYear} are set here`}. Leave not taken carries over to the next year.
      </p>
      {/* Only for moving people over from the old intranet: changing the first year drops the days granted for earlier years. */}
      <details className="rounded-lg border border-gray-100 px-3 py-2 text-sm">
        <summary className="min-h-11 cursor-pointer py-1 font-medium text-gray-700 sm:min-h-0">Before the Intranet</summary>
        <div className="mt-3 space-y-3">
          <p className="text-xs text-amber-700">
            Only for leave left from before the Intranet (the old intranet). Changing the first year removes the days granted for the years before it, and with them the leave carried over from those years.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              id={`start-${row.person.id}`}
              label="First year in the app"
              type="number"
              min={2020}
              max={year}
              step={1}
              required
              value={startYear}
              onChange={(e) => setStartYear(e.target.value)}
            />
            <Input id={`carried-${row.person.id}`} label={`Carried over into ${startYear || 'that year'}`} {...number} value={carriedOver} onChange={(e) => setCarriedOver(e.target.value)} />
          </div>
        </div>
      </details>
      {!row.isAdmin && (
        <label className="flex min-h-11 items-start gap-3 text-sm text-gray-700 sm:min-h-0">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#CC1F1F]" checked={approvesTrips} onChange={(e) => setApprovesTrips(e.target.checked)} />
          <span>
            Approves business trips
            <span className="block text-xs text-gray-500">Can approve or reject everyone's business trip requests, besides their manager and the administrators.</span>
          </span>
        </label>
      )}
      <label className={`flex min-h-11 items-start gap-3 text-sm sm:min-h-0 ${isAdmin ? 'text-gray-700' : 'text-gray-500'}`}>
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 accent-[#CC1F1F]"
          checked={noApproval}
          disabled={!isAdmin}
          onChange={(e) => setNoApproval(e.target.checked)}
        />
        <span>
          Leave without approval
          <span className="block text-xs text-gray-500">
            Their own leave is approved as soon as they enter it, without the manager's decision (e.g. the CEO).{!isAdmin && ' Only administrators change it.'}
          </span>
        </span>
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11" isLoading={busy}>
          Save
        </Button>
        <Button type="button" variant="ghost" className="min-h-11" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function Employees({ onChange }: { onChange: () => void }) {
  const { data, error, reload } = useApi<EmployeesResponse>('/api/leave/employees');
  const [editing, setEditing] = useState<string | null>(null);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  if (!data.employees.length) return <Empty>Nobody has access to Leave yet.</Empty>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">Everyone with access to Leave. Set each person's days of leave and who approves business trips (the manager is set in User management); people not set up yet use 26 days a year.</p>
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
        {data.employees.map((row) => (
          <Card key={row.person.id}>
            <CardBody>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-gray-900 [overflow-wrap:anywhere]">
                    {row.person.name}
                    {row.managesLeave && (
                      <span className="ml-2 align-middle rounded-full bg-gray-100 px-2 py-0.5 text-xs font-normal text-gray-600">{row.isAdmin ? 'Admin' : 'Leave admin'}</span>
                    )}
                  </h3>
                  <p className="truncate text-sm text-gray-500">{row.person.email}</p>
                  <p className="mt-1 text-sm text-gray-600">
                    Manager: {row.manager?.name ?? '—'} · {formatDays(row.settings.annualDays)} a year
                    {data.nextYear !== null && row.nextAllowance !== null && row.nextAllowance !== row.settings.annualDays && (
                      <> · {formatDays(row.nextAllowance)} in {data.nextYear}</>
                    )}
                    {!row.configured && <span className="ml-2 text-amber-700">Not set up</span>}
                  </p>
                  {row.approvesTrips && !row.isAdmin && <p className="mt-1 text-sm text-gray-600">Approves business trips</p>}
                  {row.noApproval && <p className="mt-1 text-sm text-gray-600">Leave without approval</p>}
                </div>
                {editing !== row.person.id && (
                  <Button variant="secondary" size="sm" className="min-h-11 sm:min-h-0" onClick={() => setEditing(row.person.id)}>
                    <Pencil size={14} />
                    Edit
                  </Button>
                )}
              </div>
              <div className="mt-4">
                <BalanceSummary balance={row.balance} />
              </div>
              {editing === row.person.id && (
                <EditForm
                  row={row}
                  year={data.year}
                  nextYear={data.nextYear}
                  onCancel={() => setEditing(null)}
                  onSaved={() => {
                    setEditing(null);
                    reload();
                    onChange();
                  }}
                />
              )}
            </CardBody>
          </Card>
        ))}
      </div>
    </div>
  );
}
