import { useState } from 'react';
import { createPortal } from 'react-dom';
import { FolderLock } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { seesEmployeeFiles, type EmployeeDocument, type FilePerson } from '../../../shared/employeeFiles.ts';
import { formatDay } from '../../../shared/format.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { ErrorNote, Loading } from '../../components/States';
import { useAuth } from '../../lib/auth';
import { useApi } from '../leave/useApi';
import { FILES_API } from './common';
import { DocumentButtons } from './DocumentButtons';
import { StatusPill } from './StatusPill';

function FilesDialog({ personId, name, onClose }: { personId: string; name: string; onClose: () => void }) {
  const { data, error } = useApi<{ person: FilePerson; documents: EmployeeDocument[] }>(`${FILES_API}&view=person&id=${personId}`);
  const navigate = useNavigate();
  // What is there or should be there; optional documents nobody added stay out.
  const shown = data?.person.statuses.filter((s) => s.state !== 'optional' && s.state !== 'not-needed' || data.documents.some((d) => d.typeId === s.typeId)) ?? [];
  // Outside the card: on the org chart it sits in a panel that moves.
  return createPortal(
    <Dialog title={`Files: ${name}`} onClose={onClose} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Close</Button>
        <Button onClick={() => navigate(`/team/files/${personId}`)}>Add or edit</Button>
      </>
    }>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading compact />}
      {data && !shown.length && <p>No documents.</p>}
      <ul aria-label="Documents" className="divide-y divide-gray-100">
        {shown.map((s) => (
          <li key={s.typeId} aria-label={s.name} className="py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="min-w-0 font-medium text-gray-900 [overflow-wrap:anywhere]">{s.name}</p>
              <StatusPill status={s} />
            </div>
            {data!.documents.filter((d) => d.typeId === s.typeId).map((d) => (
              <div key={d.id} className="mt-2 flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-gray-900 [overflow-wrap:anywhere]">{d.note || d.fileName}</p>
                  <p className="text-xs text-gray-500">{[d.signedOn && `dated ${formatDay(d.signedOn)}`, d.validUntil ? `valid until ${formatDay(d.validUntil)}` : 'no end date'].filter(Boolean).join(' · ')}</p>
                </div>
                <DocumentButtons document={d} />
              </div>
            ))}
          </li>
        ))}
      </ul>
    </Dialog>,
    window.document.body,
  );
}

/** "Files" on a person's card in Team (Paweł 29.12.2026): a look at their documents, only for people with "Employee files". */
export function FilesButton({ personId, name }: { personId: string; name: string }) {
  const user = useAuth((s) => s.user);
  const [open, setOpen] = useState(false);
  if (!user || !seesEmployeeFiles(user)) return null;
  return (
    <>
      <Button variant="secondary" size="sm" className="pointer-coarse:min-h-11" aria-label={`Files of ${name}`} onClick={() => setOpen(true)}><FolderLock size={16} /> Files</Button>
      {open && <FilesDialog personId={personId} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}
