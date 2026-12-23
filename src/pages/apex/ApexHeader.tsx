import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { useAuth } from '../../lib/auth';

const TABS = [
  { to: '/apex', label: 'Chat' },
  { to: '/apex/history', label: 'Team history' },
  { to: '/apex/insights', label: 'Insights' },
];

/** The header of the AI Assistant; administrators switch between the chat, Team history and Insights with tabs. */
export function ApexHeader({ children }: { children: ReactNode }) {
  const isAdmin = useAuth((s) => s.user?.role === 'admin');
  return (
    <>
      <PageHeader title="AI Assistant" icon={Sparkles}>{children}</PageHeader>
      {isAdmin && <ModuleTabs label="AI Assistant" tabs={TABS} />}
    </>
  );
}
