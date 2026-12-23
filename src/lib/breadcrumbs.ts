import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';

// Breadcrumbs (Paweł 15.12.2026, "full path"): the pages above the current one, from Home down. PageHeader draws them.

export type Crumb = { to: string; label: string };

export const HOME: Crumb = { to: '/', label: 'Home' };

/** What a page inside a module says about itself in the module's header. */
export type PageHead = { title: string; facts?: string };

/** Set by a module page (Contracts, Complaints…) so a page inside it can add its own steps and title to the header. */
export const CrumbsContext = createContext<{ setCrumbs: (crumbs: Crumb[]) => void; setHead: (head: PageHead | null) => void } | null>(null);

/**
 * The header of a module that stays on every page of it: Home on the module's tabs, "Home › Module" on a page inside
 * it (a contract, a new complaint), plus what that page adds with useExtraCrumbs. `title` is the module's name on its
 * tabs and the thing itself on a page inside (usePageHead; Paweł 23.12.2026, D2); `onTab` tells the two apart, so
 * "New contract" and the like show on the tabs only.
 */
export function useModuleTrail(module: Crumb, tabs: string[]) {
  const { pathname } = useLocation();
  const [extra, setCrumbs] = useState<Crumb[]>([]);
  const [head, setHead] = useState<PageHead | null>(null);
  const here = pathname.replace(/\/+$/, '') || '/';
  const onTab = here === module.to || tabs.includes(here);
  const context = useMemo(() => ({ setCrumbs, setHead }), []);
  return {
    trail: onTab ? [HOME] : [HOME, module, ...extra],
    title: (!onTab && head?.title) || module.label,
    /** The line under the title of a page inside the module; undefined on the tabs. */
    facts: onTab ? undefined : (head?.facts ?? ''),
    onTab,
    context,
  };
}

/** Adds steps between the module and this page, e.g. "Archive (old intranet)" above an archived contract. */
export function useExtraCrumbs(crumbs: Crumb[]) {
  const set = useContext(CrumbsContext)?.setCrumbs;
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    if (!set) return;
    set(JSON.parse(key) as Crumb[]);
    return () => set([]);
  }, [set, key]);
}

/** The title of a page inside a module: the thing itself ("Acme Foods · 7-S-TT-2026"), with its facts under it. */
export function usePageHead(title: string | undefined, facts?: string) {
  const set = useContext(CrumbsContext)?.setHead;
  useEffect(() => {
    if (!set || !title) return;
    set({ title, facts });
    return () => set(null);
  }, [set, title, facts]);
}
