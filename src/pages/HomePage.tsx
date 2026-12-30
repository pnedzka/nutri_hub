import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { arrange, resolveLayout, type Placed } from '../../shared/homeLayout';
import { sectionsFor } from '../apps';
import { AppCard } from '../components/AppCard';
import { useAuth } from '../lib/auth';
import { useDevice, useHomeLayouts, useHomeWidgets } from '../lib/homeLayout';
import { useMyProfile } from '../lib/people';
import { firstName } from '../lib/user';
import { DoorCodesWidget } from './home/DoorCodesWidget';
import { ContestWidget } from './home/ContestWidget';
import { HomeWidget } from './home/HomeWidget';
import { WelcomeCard } from './home/WelcomeCard';

/**
 * The home page: a dashboard of widgets (decision of 23.11.2026; the apps are in the side menu). Each person sees the
 * widgets of their role, department and apps (canSeeWidget, shared/dashboard.ts; the server checks again), in the usual
 * order or as they arranged them for this kind of screen on /customize (30.12.2026, shared/homeLayout.ts). The usual
 * order: door codes for someone standing at the door with a phone (3.12.2026), Latest news (26.11.2026), My results
 * (30.12.2026), contests, Contracts with Deliveries under it beside the leaderboard (10.12.2026), Calendar. Someone
 * with no widget gets the app tiles instead, so the page is never empty.
 */
export function HomePage() {
  const user = useAuth((s) => s.user);
  const profile = useMyProfile();
  const device = useDevice();
  const widgets = useHomeWidgets();
  const layouts = useHomeLayouts((s) => (s.userId === user?.id ? s.layouts : null));
  const load = useHomeLayouts((s) => s.load);
  const userId = user?.id;
  useEffect(() => {
    if (userId) void load(userId);
  }, [load, userId]);
  if (!user) return null;
  const { shown } = resolveLayout(layouts?.[device], widgets);
  return (
    <div className="space-y-6 sm:space-y-8">
      <WelcomeCard name={firstName(user)} email={user.email} avatarUrl={profile?.avatarUrl ?? null} customize={widgets.length > 0} />
      {widgets.length === 0 ? (
        <>
          <DoorCodesWidget />
          <ContestWidget />
          <AppTiles />
        </>
      ) : !layouts ? null : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-gray-300 px-5 py-8 text-center text-sm text-gray-600">
          You removed every widget from this page. <Link to="/customize" className="font-medium link">Add widgets</Link>
        </p>
      ) : device === 'desktop' ? (
        arrange(shown).map(({ left, right }) =>
          right.length ? (
            <div key={left[0].id} className="flex items-start gap-6">
              <Column widgets={left} />
              <Column widgets={right} />
            </div>
          ) : (
            left.map((p) => <HomeWidget key={p.id} id={p.id} />)
          ),
        )
      ) : (
        shown.map((p) => <HomeWidget key={p.id} id={p.id} />)
      )}
    </div>
  );
}

/** One of two columns. A column whose widgets have nothing to show (no contest now) leaves its room to the other. */
function Column({ widgets }: { widgets: Placed[] }) {
  return (
    <div className={`min-w-0 space-y-6 empty:hidden ${widgets[0].size === 'wide' ? 'flex-[2]' : 'flex-1'}`}>
      {widgets.map((p) => <HomeWidget key={p.id} id={p.id} />)}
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
