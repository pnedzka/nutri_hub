import { Laptop } from 'lucide-react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { CrumbsContext, useModuleTrail } from '../../lib/breadcrumbs';
import { EquipmentTab } from './EquipmentTab';
import { OnboardingDetailPage } from './OnboardingDetailPage';
import { PeopleTab } from './PeopleTab';
import { TasksTab } from './TasksTab';

const TABS = [
  { to: '/onboarding', label: 'New people' },
  { to: '/onboarding/equipment', label: 'Equipment' },
  { to: '/onboarding/tasks', label: 'Task list' },
];

/**
 * Onboarding (/onboarding, Paweł 27.12.2026): what to prepare for each new person, step by step with instructions; the
 * register of company equipment (moved from the old intranet); and the task list new people start with. API:
 * api/_lib/onboarding.ts, rules: shared/onboarding.ts.
 */
export function OnboardingPage() {
  const { trail, title, facts, onTab, context } = useModuleTrail({ to: '/onboarding', label: 'Onboarding' }, TABS.map((t) => t.to));
  return (
    <div className="space-y-6">
      <PageHeader title={title} trail={trail} icon={Laptop} facts={!onTab}>
        {onTab ? 'Equipment and accounts for new people, step by step.' : facts}
      </PageHeader>
      <ModuleTabs label="Onboarding" tabs={TABS} />
      <CrumbsContext.Provider value={context}>
        <Routes>
          <Route index element={<PeopleTab />} />
          <Route path="equipment" element={<EquipmentTab />} />
          <Route path="tasks" element={<TasksTab />} />
          <Route path=":id" element={<OnboardingDetailPage />} />
          <Route path="*" element={<Navigate to="/onboarding" replace />} />
        </Routes>
      </CrumbsContext.Provider>
    </div>
  );
}
