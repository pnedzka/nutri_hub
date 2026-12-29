import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { problemsOf, type DocumentType, type EmployeeDocument, type FilePerson } from '../../../shared/employeeFiles.ts';
import { formatDay } from '../../../shared/format.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { ErrorNote, Loading } from '../../components/States';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { FILES_API } from './common';
import { DocumentButtons } from './DocumentButtons';
import { DocumentDialog } from './DocumentDialog';
import { StatusPill } from './StatusPill';

/** A person's documents over Team: look, add what is missing, replace. Deleting and the history are in the full file. */
export function FilesDialog({ personId, name, onClose, onChanged }: { personId: string; name: string; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload } = useApi<{ person: FilePerson; types: DocumentType[]; documents: EmployeeDocument[] }>(`${FILES_API}&view=person&id=${personId}`);
  const [form, setForm] = useState<{ typeId: string | null; document: EmployeeDocument | null } | null>(null);
  const toast = useToast();
  // What is there or should be there; optional documents nobody added stay out.
  const shown = data?.person.statuses.filter((s) => s.state !== 'optional' && s.state !== 'not-needed' || data.documents.some((d) => d.typeId === s.typeId)) ?? [];
  const wanted = new Set(data ? problemsOf(data.person).map((s) => s.typeId) : []);

  const saved = () => {
    toast.success(form?.document ? 'Saved' : 'Document added');
    setForm(null);
    reload();
    onChanged();
  };
  // Outside the card: on the org chart it sits in a panel that moves. The form takes the window's place, then it comes back.
  return createPortal(
    form && data ? (
      <DocumentDialog userId={personId} name={name} types={data.types} typeId={form.typeId} document={form.document} onClose={() => setForm(null)} onSaved={saved} />
    ) : (
      <Dialog title={`Files: ${name}`} onClose={onClose} footer={
        <>
          <Link to={`/team/files/${personId}`} className="link inline-flex w-full items-center text-sm sm:mr-auto sm:w-auto pointer-coarse:min-h-11">Open the full file</Link>
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button variant="secondary" disabled={!data} onClick={() => setForm({ typeId: null, document: null })}><Plus size={16} /> Other document</Button>
        </>
      }>
        {error && <ErrorNote>{error}</ErrorNote>}
        {!data && !error && <Loading compact />}
        {data && !shown.length && <p>No documents.</p>}
        <ul aria-label="Documents" className="divide-y divide-gray-100">
          {shown.map((s) => (
            <li key={s.typeId} aria-label={s.name} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-center gap-3">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="min-w-0 font-medium text-gray-900 [overflow-wrap:anywhere]">{s.name}</p>
                  <StatusPill status={s} />
                </div>
                {wanted.has(s.typeId) && (
                  <Button size="sm" className="shrink-0 pointer-coarse:min-h-11" aria-label={`Add ${s.name}`} onClick={() => setForm({ typeId: s.typeId, document: null })}><Plus size={16} /> Add</Button>
                )}
              </div>
              {data!.documents.filter((d) => d.typeId === s.typeId).map((d) => (
                <div key={d.id} className="mt-2 flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-gray-900 [overflow-wrap:anywhere]">{d.note || d.fileName}</p>
                    <p className="text-xs text-gray-500">{[d.signedOn && `dated ${formatDay(d.signedOn)}`, d.validUntil ? `valid until ${formatDay(d.validUntil)}` : 'no end date'].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-2">
                    <DocumentButtons document={d} />
                    <Button variant="secondary" size="sm" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" aria-label={`Edit or replace ${d.fileName}`} title="Edit or replace" onClick={() => setForm({ typeId: d.typeId, document: d })}><Pencil size={16} /></Button>
                  </div>
                </div>
              ))}
            </li>
          ))}
        </ul>
      </Dialog>
    ),
    window.document.body,
  );
}
