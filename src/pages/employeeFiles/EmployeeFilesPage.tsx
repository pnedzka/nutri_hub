import { UsersRound } from 'lucide-react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { CrumbsContext, useModuleTrail } from '../../lib/breadcrumbs';
import { TeamTabs } from '../team/TeamTabs';
import { FilesTab } from './FilesTab';
import { PersonPage } from './PersonPage';
import { TypesTab } from './TypesTab';

/**
 * Employee files (Team → Employee files, /team/files; Paweł 29.12.2026: a tab of Team, only for people with the
 * permission): each person's contract, NDA, equipment protocols and other documents as attached files, what is missing
 * and what ends soon. API: api/_lib/employeeFiles.ts, rules: shared/employeeFiles.ts.
 */
export function EmployeeFilesPage() {
  const { trail, title, facts, onTab, context } = useModuleTrail({ to: '/team', label: 'Team' }, ['/team/files']);
  return (
    <div className="space-y-6">
      <PageHeader title={title} trail={trail} icon={UsersRound} facts={!onTab}>
        {onTab ? "Everyone's contracts, NDAs and equipment protocols: what is missing and what ends soon." : facts}
      </PageHeader>
      {onTab && <TeamTabs value="files" />}
      <CrumbsContext.Provider value={context}>
        <Routes>
          <Route index element={<FilesTab />} />
          <Route path="requirements" element={<TypesTab />} />
          <Route path=":id" element={<PersonPage />} />
          <Route path="*" element={<Navigate to="/team/files" replace />} />
        </Routes>
      </CrumbsContext.Provider>
    </div>
  );
}
