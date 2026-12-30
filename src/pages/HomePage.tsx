import { canSeeWidget } from '../../shared/dashboard';
import { available, sectionsFor } from '../apps';
import { AppCard } from '../components/AppCard';
import { LatestNews } from '../components/LatestNews';
import { useAuth } from '../lib/auth';
import { useMyProfile } from '../lib/people';
import { firstName } from '../lib/user';
import { CalendarWidget } from './home/CalendarWidget';
import { ContestWidget } from './home/ContestWidget';
import { ContractsWidget } from './home/ContractsWidget';
import { DeliveriesWidget } from './home/DeliveriesWidget';
import { DoorCodesWidget } from './home/DoorCodesWidget';
import { LeaderboardWidget } from './home/LeaderboardWidget';
import { ResultsWidget } from './home/ResultsWidget';
import { WelcomeCard } from './home/WelcomeCard';

/**
 * The home page: a dashboard of widgets (decision of 23.11.2026; the apps are in the side menu). Each person sees the
 * widgets of their role, department and apps (canSeeWidget, shared/dashboard.ts); the server checks again. Someone
 * with no widget gets the app tiles instead, so the page is never empty.
 */
export function HomePage() {
  const user = useAuth((s) => s.user);
  const profile = useMyProfile();
  if (!user) return null;
  const name = firstName(user);
  const viewer = { role: user.role, apps: user.apps, department: profile?.department ?? null };
  const contracts = canSeeWidget(viewer, 'contracts');
  const leaderboard = canSeeWidget(viewer, 'leaderboard');
  const news = canSeeWidget(viewer, 'news', available('news'));
  const calendar = canSeeWidget(viewer, 'calendar', available('leave'));
  const deliveries = canSeeWidget(viewer, 'deliveries', available('contracts'));
  const results = canSeeWidget(viewer, 'results', available('sales'));
  const anyWidget = contracts || leaderboard || news || calendar || deliveries || results;
  return (
    <div className="space-y-6 sm:space-y-8">
      <WelcomeCard name={name} email={user.email} avatarUrl={profile?.avatarUrl ?? null} />
      {/* Office door codes first, above Latest news (owner's request, 3.12.2026): collapsed to one row, for someone
          standing at the door with a phone. Hidden until there are codes, except for those who add them. */}
      <DoorCodesWidget />
      {/* Then Latest news, so new posts are seen as soon as the hub opens (owner's request, 26.11.2026). */}
      {news && <LatestNews />}
      {/* A trader's own quarter, calls and meetings with clients (Paweł 30.12.2026). */}
      {results && <ResultsWidget />}
      <ContestWidget />
      {/* Deliveries (logistics, 9.12.2026): overdue and this week's deliveries of Contracts → Deliveries. Beside the
          leaderboard it goes under Contracts (below), so the tall leaderboard leaves no empty space (Paweł 10.12.2026). */}
      {deliveries && !(contracts && leaderboard) && <DeliveriesWidget />}
      {/* Wide screens (xl): Contracts (two columns) beside the leaderboard, Deliveries under Contracts; either alone
          takes the whole width. Narrower screens (an iPad upright, phones): one column, Contracts, Deliveries,
          leaderboard. */}
      {(contracts || leaderboard) && (
        <div className="grid grid-cols-1 items-start gap-4 sm:gap-6 xl:grid-cols-3">
          {contracts && leaderboard ? (
            <div className="min-w-0 space-y-4 sm:space-y-6 xl:col-span-2">
              <ContractsWidget />
              {deliveries && <DeliveriesWidget />}
            </div>
          ) : (
            contracts && <ContractsWidget className="xl:col-span-3" />
          )}
          {leaderboard && <LeaderboardWidget className={contracts ? '' : 'xl:col-span-3'} />}
        </div>
      )}
      {/* The week across the whole width (seven columns on wide screens, the days with entries on phones). */}
      {calendar && <CalendarWidget />}
      {!anyWidget && <AppTiles />}
    </div>
  );
}

const sectionId = (title: string) => `section-${title.toLowerCase().replace(/\s+/g, '-')}`;

/** The tiles, for people without widgets (the same apps as in the menu). */
function AppTiles() {
  const user = useAuth((s) => s.user);
  if (!user) return null;
  const sections = sectionsFor(user);
  if (sections.length === 0) {
    return (
      <p className="rounded-xl border border-gray-100 bg-white px-5 py-4 text-sm text-gray-600 shadow-sm">
        You don't have access to any apps yet. Ask your administrator to give you access.
      </p>
    );
  }
  return (
    <>
      {sections.map((section) => (
        <section key={section.title} aria-labelledby={sectionId(section.title)}>
          <h2 id={sectionId(section.title)} className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
            {section.title}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {section.apps.map((app) => (
              <li key={app.id}>
                <AppCard app={app} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
