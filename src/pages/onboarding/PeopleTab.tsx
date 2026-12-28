import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDayPl } from '../../../shared/format.ts';
import { LAPTOP_NAMES_PL, type Helper, type OnboardingSummary } from '../../../shared/onboarding.ts';
import { toPolish } from '../../../shared/polish.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Pill } from '../../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { useApi } from '../leave/useApi';
import { ONBOARDING_API, post, useDeleteOnboarding } from './common';
import { OnboardingDialog } from './OnboardingDialog';

export function ProgressBar({ done, total }: { done: number; total: number }) {
  return (
    <div className="flex items-center gap-3">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        <div className="h-full rounded-full bg-green-600" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <span className="shrink-0 text-xs text-gray-500">Zrobione: {done} z {total}</span>
    </div>
  );
}

function PersonCard({ person, onDelete }: { person: OnboardingSummary; onDelete: (person: OnboardingSummary) => void }) {
  return (
    <li aria-label={person.fullName}>
      <Card className="relative h-full space-y-3 p-5 hover:border-gray-200">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link to={`/onboarding/${person.id}`} className="font-semibold text-gray-900 [overflow-wrap:anywhere] after:absolute after:inset-0">{person.fullName}</Link>
            <p className="text-sm text-gray-500 [overflow-wrap:anywhere]">{[person.jobTitle, person.department].filter(Boolean).join(' · ') || LAPTOP_NAMES_PL[person.laptop]}</p>
          </div>
          {/* Above the link that covers the card. */}
          <div className="relative z-10 -my-1.5 -mr-2 flex shrink-0 items-center gap-1">
            {person.closedAt ? <Pill tone="green">Zakończone</Pill> : person.overdue > 0 ? <Pill tone="red">Po terminie: {person.overdue}</Pill> : null}
            <ActionsMenu label={`Działania: ${person.fullName}`} actions={[{ label: 'Otwórz', to: `/onboarding/${person.id}` }, { label: 'Usuń', danger: true, onSelect: () => onDelete(person) }]} />
          </div>
        </div>
        <ProgressBar done={person.done} total={person.total} />
        <p className="text-xs text-gray-500">
          {[person.startDate ? `Start: ${formatDayPl(person.startDate)}` : 'Bez daty startu', person.leadName && `prowadzi ${person.leadName}`, !person.userId && 'jeszcze bez konta'].filter(Boolean).join(' · ')}
        </p>
      </Card>
    </li>
  );
}

export function PeopleTab() {
  const { data, error, reload } = useApi<{ onboardings: OnboardingSummary[]; helpers: Helper[] }>(`${ONBOARDING_API}&view=board`);
  const [starting, setStarting] = useState(false);
  const navigate = useNavigate();
  const deleteOnboarding = useDeleteOnboarding();
  const remove = async (person: OnboardingSummary) => {
    if (await deleteOnboarding(person)) reload();
  };
  const open = data?.onboardings.filter((o) => !o.closedAt) ?? [];
  const finished = data?.onboardings.filter((o) => o.closedAt) ?? [];
  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button onClick={() => setStarting(true)}><Plus size={16} />Rozpocznij wdrożenie</Button>
      </div>
      {error && <ErrorNote>{toPolish(error)}</ErrorNote>}
      {!data && !error && <Loading label="Wczytywanie…" />}
      {data && !open.length && <EmptyState card>Nikogo teraz nie wdrażamy. Rozpocznij wdrożenie, gdy tylko wiadomo, kto i kiedy zaczyna.</EmptyState>}
      {open.length > 0 && <ul className="grid gap-4 sm:grid-cols-2">{open.map((o) => <PersonCard key={o.id} person={o} onDelete={(p) => void remove(p)} />)}</ul>}
      {finished.length > 0 && (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-gray-700">Zakończone ({finished.length})</summary>
          <ul className="mt-3 grid gap-4 sm:grid-cols-2">{finished.map((o) => <PersonCard key={o.id} person={o} onDelete={(p) => void remove(p)} />)}</ul>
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
