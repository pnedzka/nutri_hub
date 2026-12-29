import { useEffect } from 'react';
import { IdCard, UsersRound } from 'lucide-react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Avatar } from '../../components/Avatar';
import { PageHeader } from '../../components/PageHeader';
import { CrumbsContext, useModuleTrail } from '../../lib/breadcrumbs';
import { usePeople } from '../../lib/people';
import { TeamTabs } from '../team/TeamTabs';
import { FilesTab } from './FilesTab';
import { PersonPage } from './PersonPage';
import { TypesTab } from './TypesTab';

const CARD_LINK = 'inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F] focus-visible:ring-offset-2 pointer-coarse:min-h-11';

/**
 * Employee files (Team → Employee files, /team/files; Paweł 29.12.2026: a tab of Team, only for people with the
 * permission): each person's contract, NDA, equipment protocols and other documents as attached files, what is missing
 * and what ends soon. API: api/_lib/employeeFiles.ts, rules: shared/employeeFiles.ts.
 */
export function EmployeeFilesPage() {
  const { trail, title, facts, onTab, context } = useModuleTrail({ to: '/team', label: 'Team' }, ['/team/files']);
  const { pathname } = useLocation();
  const { people, load } = usePeople();
  useEffect(() => void load(), [load]);
  // A person's page looks like their card in Team and leads back to it; former employees are no longer in Team.
  const personId = onTab ? undefined : /^\/team\/files\/([0-9a-f-]{36})\/?$/.exec(pathname)?.[1];
  const member = people?.find((p) => p.id === personId);
  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        trail={trail}
        icon={personId ? undefined : UsersRound}
        photo={personId && <Avatar name={member?.name ?? title} email={member?.email ?? ''} url={member?.avatarUrl ?? null} />}
        actions={member && <Link to={`/team?view=chart&person=${member.id}`} className={CARD_LINK}><IdCard size={16} /> Card in Team</Link>}
        facts={!onTab}
      >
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
