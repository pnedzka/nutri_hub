import { Laptop } from 'lucide-react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { CrumbsContext, useModuleTrail } from '../../lib/breadcrumbs';
import { OnboardingDetailPage } from './OnboardingDetailPage';
import { PeopleTab } from './PeopleTab';
import { TasksTab } from './TasksTab';

const TABS = [
  { to: '/onboarding', label: 'New people' },
  { to: '/onboarding/tasks', label: 'Task list' },
];

/**
 * Onboarding (/onboarding, Paweł 27.12.2026): what to prepare for each new person, step by step with instructions, and
 * the task list new people start with. The register of equipment is a module of its own (/equipment). API:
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
          {/* The register's address until 28.12.2026. */}
          <Route path="equipment" element={<Navigate to="/equipment" replace />} />
          <Route path="tasks" element={<TasksTab />} />
          <Route path=":id" element={<OnboardingDetailPage />} />
          <Route path="*" element={<Navigate to="/onboarding" replace />} />
        </Routes>
      </CrumbsContext.Provider>
    </div>
  );
}
