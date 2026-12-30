import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigationType } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { pageTitle } from '../lib/pageTitle';
import { useMyProfile, usePeople } from '../lib/people';
import { AppHeader, type HeaderLink } from './AppHeader';
import { ApexAssistant } from './apex/ApexAssistant';
import { ErrorBoundary } from './ErrorBoundary';
import { Footer } from './Footer';
import { NotificationBell } from './NotificationBell';
import { MenuButton, MobileNav, SideNav } from './SideNav';

/** Links inside the hub go through the router, so the page does not reload. */
const HubLink: HeaderLink = ({ href, ...props }) => {
  const { pathname } = useLocation();
  // On the page it leads to (e.g. the logo on the home screen) the link goes back to the top of the page.
  return <Link to={href} onClick={() => href === pathname && window.scrollTo({ top: 0, behavior: 'smooth' })} {...props} />;
};

export function Layout({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const load = usePeople((s) => s.load);
  const profile = useMyProfile();
  // The photo in the header comes from Team (signed link); without it the initials show.
  useEffect(() => void load(), [load]);
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pageTitle(pathname);
  }, [pathname]);
  // A new page (a link, the logo, the menu) opens at the top; Back and Forward keep the browser's position.
  // Only a change of the path counts: a replace on the same page (e.g. Save draft in a contract) keeps the position.
  const navigationType = useNavigationType();
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  // The BID board has five columns: Purchase uses the whole width of a wide screen (K2, 23.12.2026).
  const wide = /^\/purchase(\/|$)/.test(pathname);
  return (
    <div className="min-h-screen flex flex-col">
      <AppHeader
        appName="Intranet"
        hubUrl=""
        wide={wide}
        user={user && { name: user.name, email: user.email, role: user.role, avatarUrl: profile?.avatarUrl ?? null }}
        onSignOut={() => void signOut()}
        menu={<MenuButton open={menuOpen} onOpen={() => setMenuOpen(true)} />}
        actions={<NotificationBell />}
        Link={HubLink}
      />
      <MobileNav open={menuOpen} onOpenChange={setMenuOpen} />
      {/* The side menu (apps) next to the page; on phones and tablets it opens from the top bar. */}
      <div className={`flex-1 w-full mx-auto flex ${wide ? '' : 'max-w-[1400px]'}`}>
        <SideNav />
        <main className="flex-1 min-w-0 safe-x sm:px-6 py-4 sm:py-8 lg:py-12">
          <div className={wide ? '' : 'max-w-6xl mx-auto'}>
            {/* A crash on one page keeps the header and the menu (and clears when another page opens). */}
            <ErrorBoundary where="page" resetKey={pathname}>
              {children}
            </ErrorBoundary>
          </div>
        </main>
      </div>
      {/* Above the side menu, which reaches the bottom of the window. The footer is the last thing on the page: anything
          under it would show the menu through (30.12.2026). While the assistant's button is there, the footer keeps its
          right end free for it; very wide windows have that room anyway. */}
      <div className="relative z-10 sm:max-[1528px]:[&:has(~.ask-apex)_footer]:pr-16">
        <Footer appName="Intranet" hubUrl="" Link={HubLink} />
      </div>
      {/* Your personal Nutri APEX: the assistant button on every screen (people with the chat). */}
      <ErrorBoundary where="apex" resetKey={pathname}>
        <ApexAssistant />
      </ErrorBoundary>
    </div>
  );
}
