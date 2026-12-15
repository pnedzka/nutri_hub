import { createContext, useContext, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

// Breadcrumbs (Paweł 15.12.2026, "full path"): the pages above the current one, from Home down. PageHeader draws them.

export type Crumb = { to: string; label: string };

export const HOME: Crumb = { to: "/", label: "Home" };

/** Set by a module page (Contracts, Complaints…) so a page inside it can add its own steps to the module's trail. */
export const CrumbsContext = createContext<((crumbs: Crumb[]) => void) | null>(
  null,
);

/**
 * The trail of a module whose header stays on every page of it: Home on the module's tabs, "Home › Module" on a
 * page inside it (a contract, a new complaint), plus what that page adds with useExtraCrumbs.
 */
export function useModuleTrail(module: Crumb, tabs: string[]) {
  const { pathname } = useLocation();
  const [extra, setExtra] = useState<Crumb[]>([]);
  const here = pathname.replace(/\/+$/, "") || "/";
  const onTab = here === module.to || tabs.includes(here);
  return { trail: onTab ? [HOME] : [HOME, module, ...extra], setExtra };
}

/** Adds steps between the module and this page, e.g. "Archive (intranet)" above an archived contract. */
export function useExtraCrumbs(crumbs: Crumb[]) {
  const set = useContext(CrumbsContext);
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    if (!set) return;
    set(JSON.parse(key) as Crumb[]);
    return () => set([]);
  }, [set, key]);
}
