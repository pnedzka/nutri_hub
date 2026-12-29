import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { gapsOf, seesEmployeeFiles, statusPhrase, type FilePerson } from '../../../shared/employeeFiles.ts';
import { useAuth } from '../../lib/auth';
import { useApi } from '../leave/useApi';
import { FILES_API } from './common';
import { FilesDialog } from './FilesDialog';
import { TeamFilesContext, useTeamFiles } from './teamFiles';

function LoadedFiles({ children }: { children: ReactNode }) {
  // Only marks on the cards: when it cannot be read, Team works without them.
  const { data, reload } = useApi<{ people: FilePerson[] }>(FILES_API);
  const [shown, setShown] = useState<{ id: string; name: string } | null>(null);
  const gaps = useMemo(() => new Map((data?.people ?? []).flatMap((p) => {
    const lacking = gapsOf(p);
    return lacking.length ? [[p.id, { name: p.name, text: lacking.map(statusPhrase).join(', ') }] as const] : [];
  })), [data]);
  const open = useCallback((person: { id: string; name: string }) => setShown(person), []);
  const files = useMemo(() => ({ gaps, open }), [gaps, open]);
  return (
    <TeamFilesContext.Provider value={files}>
      {children}
      {shown && <FilesDialog personId={shown.id} name={shown.name} onClose={() => setShown(null)} onChanged={reload} />}
    </TeamFilesContext.Provider>
  );
}

/** Around Team: the window with a person's documents and what each file lacks, only for people with "Employee files". */
export function DocumentGaps({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && seesEmployeeFiles(user) ? <LoadedFiles>{children}</LoadedFiles> : <>{children}</>;
}

/**
 * The orange triangle on a person's card (Paweł 29.12.2026): a required document is missing or has expired. A click
 * opens the documents, so it never sits inside another button.
 */
export function DocumentWarning({ personId, className = '' }: { personId: string; className?: string }) {
  const files = useTeamFiles();
  const gap = files?.gaps.get(personId);
  if (!files || !gap) return null;
  const text = `Documents to complete. ${gap.text}`;
  return (
    <button
      type="button"
      aria-label={text}
      title={text}
      onClick={() => files.open({ id: personId, name: gap.name })}
      className={`touch-compact relative inline-flex shrink-0 rounded-md p-1 text-amber-500 transition after:absolute after:-inset-2 after:content-[''] hover:bg-amber-50 hover:text-amber-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F] ${className}`}
    >
      <TriangleAlert size={18} aria-hidden />
    </button>
  );
}
