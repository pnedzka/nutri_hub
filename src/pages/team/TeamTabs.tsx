import { FolderLock, LayoutGrid, Network } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { seesEmployeeFiles } from '../../../shared/employeeFiles.ts';
import { ViewTabs } from '../../components/ModuleTabs';
import { ScrollRow } from '../../components/ScrollRow';
import { useAuth } from '../../lib/auth';

export type TeamView = 'chart' | 'list';

/** The tabs of Team; "Employee files" (/team/files, 29.12.2026) only for people with that permission. */
export function TeamTabs({ value, onView }: { value: TeamView | 'files'; onView?: (view: TeamView) => void }) {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const open = (next: TeamView | 'files') => {
    if (next === 'files') { if (value !== 'files') navigate('/team/files'); }
    else if (onView) onView(next);
    else navigate(`/team?view=${next}`);
  };
  return (
    <ScrollRow>
      <ViewTabs
        label="Team view"
        value={value}
        onChange={open}
        tabs={[
          { id: 'chart', label: (<><Network size={16} /> Org chart</>) },
          { id: 'list', label: (<><LayoutGrid size={16} /> Directory</>) },
          ...(user && seesEmployeeFiles(user) ? [{ id: 'files' as const, label: (<><FolderLock size={16} /> Employee files</>) }] : []),
        ]}
      />
    </ScrollRow>
  );
}
