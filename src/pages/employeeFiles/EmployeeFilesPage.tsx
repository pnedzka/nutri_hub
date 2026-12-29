import { FolderLock } from 'lucide-react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { CrumbsContext, useModuleTrail } from '../../lib/breadcrumbs';
import { FilesTab } from './FilesTab';
import { PersonPage } from './PersonPage';
import { TypesTab } from './TypesTab';

const TABS = [
  { to: '/employee-files', label: 'People' },
  { to: '/employee-files/requirements', label: 'Required documents' },
];

/**
 * Employee files (/employee-files, Paweł 29.12.2026): each person's contract, NDA, equipment protocols and other
 * documents as attached files, what is missing and what ends soon. API: api/_lib/employeeFiles.ts, rules:
 * shared/employeeFiles.ts.
 */
export function EmployeeFilesPage() {
  const { trail, title, facts, onTab, context } = useModuleTrail({ to: '/employee-files', label: 'Employee files' }, TABS.map((t) => t.to));
  return (
    <div className="space-y-6">
      <PageHeader title={title} trail={trail} icon={FolderLock} facts={!onTab}>
        {onTab ? "Everyone's contracts, NDAs and equipment protocols: what is missing and what ends soon." : facts}
      </PageHeader>
      <ModuleTabs label="Employee files" tabs={TABS} />
      <CrumbsContext.Provider value={context}>
        <Routes>
          <Route index element={<FilesTab />} />
          <Route path="requirements" element={<TypesTab />} />
          <Route path=":id" element={<PersonPage />} />
          <Route path="*" element={<Navigate to="/employee-files" replace />} />
        </Routes>
      </CrumbsContext.Provider>
    </div>
  );
}
