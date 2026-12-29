import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { gapsOf, seesEmployeeFiles, statusPhrase, type FilePerson } from '../../../shared/employeeFiles.ts';
import { useAuth } from '../../lib/auth';
import { useApi } from '../leave/useApi';
import { FILES_API } from './common';

const Gaps = createContext<ReadonlyMap<string, string>>(new Map());

function LoadedGaps({ children }: { children: ReactNode }) {
  // Only marks on the cards: when it cannot be read, Team works without them.
  const { data } = useApi<{ people: FilePerson[] }>(FILES_API);
  const gaps = useMemo(() => new Map((data?.people ?? []).flatMap((p) => {
    const lacking = gapsOf(p);
    return lacking.length ? [[p.id, lacking.map(statusPhrase).join(', ')] as const] : [];
  })), [data]);
  return <Gaps.Provider value={gaps}>{children}</Gaps.Provider>;
}

/** Around Team: what each person's file lacks, read once and only for people with "Employee files". */
export function DocumentGaps({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && seesEmployeeFiles(user) ? <LoadedGaps>{children}</LoadedGaps> : <>{children}</>;
}

/** The orange triangle on a person's card (Paweł 29.12.2026): a required document is missing or has expired. */
export function DocumentWarning({ personId, className = '' }: { personId: string; className?: string }) {
  const gaps = useContext(Gaps).get(personId);
  if (!gaps) return null;
  const text = `Documents to complete. ${gaps}`;
  return <span role="img" aria-label={text} title={text} className={`inline-flex shrink-0 text-amber-500 ${className}`}><TriangleAlert size={18} aria-hidden /></span>;
}
