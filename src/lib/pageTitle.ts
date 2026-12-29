// The browser tab says which page is open ("Leave – Nutri Partners"), not "Intranet" everywhere, so several tabs, the
// history and screen readers tell the pages apart. The first path segment decides; unknown paths keep "Intranet".

const TITLES: Record<string, string> = {
  '': 'Home',
  news: 'News',
  leave: 'Leave',
  contracts: 'Contracts',
  complaints: 'Complaints',
  purchase: 'Purchase',
  team: 'Team',
  profile: 'My profile',
  notifications: 'Notifications',
  users: 'User management',
  contests: 'Sales contests',
  calls: 'Phone calls analyser',
  apex: 'AI Assistant',
  calendar: 'Calendar',
  'client-transfers': 'Client transfers',
  recruitment: 'Recruitment',
  regulatory: 'Regulatory status',
  sales: 'Sales performance',
  'tool-invoices': 'Tool invoices',
  'ai-costs': 'AI costs',
  onboarding: 'Onboarding',
  equipment: 'Equipment',
  'employee-files': 'Employee files',
  downloads: 'Downloads',
};

export function pageTitle(pathname: string): string {
  const name = TITLES[pathname.split('/')[1] ?? ''] ?? 'Intranet';
  return `${name} – Nutri Partners`;
}
