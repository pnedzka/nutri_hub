import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDay } from '../../../shared/format.ts';
import { LAPTOP_NAMES, type Helper, type OnboardingSummary } from '../../../shared/onboarding.ts';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Pill } from '../../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { useApi } from '../leave/useApi';
import { ONBOARDING_API, post } from './common';
import { OnboardingDialog } from './OnboardingDialog';

export function ProgressBar({ done, total }: { done: number; total: number }) {
  return (
    <div className="flex items-center gap-3">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        <div className="h-full rounded-full bg-green-600" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <span className="shrink-0 text-xs text-gray-500">{done} of {total} done</span>
    </div>
  );
}

function PersonCard({ person }: { person: OnboardingSummary }) {
  return (
    <li aria-label={person.fullName}>
      <Card className="relative h-full space-y-3 p-5 hover:border-gray-200">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link to={`/onboarding/${person.id}`} className="font-semibold text-gray-900 [overflow-wrap:anywhere] after:absolute after:inset-0">{person.fullName}</Link>
            <p className="text-sm text-gray-500 [overflow-wrap:anywhere]">{[person.jobTitle, person.department].filter(Boolean).join(' · ') || LAPTOP_NAMES[person.laptop]}</p>
          </div>
          {person.closedAt ? <Pill tone="green">Finished</Pill> : person.overdue > 0 ? <Pill tone="red">{person.overdue} late</Pill> : null}
        </div>
        <ProgressBar done={person.done} total={person.total} />
        <p className="text-xs text-gray-500">
          {[person.startDate ? `Starts ${formatDay(person.startDate)}` : 'No start date yet', person.leadName && `led by ${person.leadName}`, !person.userId && 'no account yet'].filter(Boolean).join(' · ')}
        </p>
      </Card>
    </li>
  );
}

export function PeopleTab() {
  const { data, error } = useApi<{ onboardings: OnboardingSummary[]; helpers: Helper[] }>(`${ONBOARDING_API}&view=board`);
  const [starting, setStarting] = useState(false);
  const navigate = useNavigate();
  const open = data?.onboardings.filter((o) => !o.closedAt) ?? [];
  const finished = data?.onboardings.filter((o) => o.closedAt) ?? [];
  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button onClick={() => setStarting(true)}><Plus size={16} />Start an onboarding</Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && !open.length && <EmptyState card>Nobody is being onboarded right now. Start a list as soon as you know who joins and when.</EmptyState>}
      {open.length > 0 && <ul className="grid gap-4 sm:grid-cols-2">{open.map((o) => <PersonCard key={o.id} person={o} />)}</ul>}
      {finished.length > 0 && (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-gray-700">Finished ({finished.length})</summary>
          <ul className="mt-3 grid gap-4 sm:grid-cols-2">{finished.map((o) => <PersonCard key={o.id} person={o} />)}</ul>
        </details>
      )}
      {starting && (
        <OnboardingDialog start={null} onClose={() => setStarting(false)} onSave={async (onboarding) => {
          const { id } = await post<{ id: string }>({ action: 'start', onboarding });
          navigate(`/onboarding/${id}`);
        }} />
      )}
    </div>
  );
}
