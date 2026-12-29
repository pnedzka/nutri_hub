import { useState } from 'react';
import { Download, FolderLock, History, MonitorSmartphone, Plus } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { completeness, currentDocument, EVENT_NAMES, type DocumentType, type EmployeeDocument, type FileEvent, type FilePerson } from '../../../shared/employeeFiles.ts';
import { extensionOf, formatSize } from '../../../shared/downloads.ts';
import { formatDay, formatDayTime } from '../../../shared/format.ts';
import { TYPE_NAMES, type HeldDevice } from '../../../shared/onboarding.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { usePageHead } from '../../lib/breadcrumbs';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { downloadHandoverCard } from '../onboarding/handoverPdf';
import { DocumentDialog } from './DocumentDialog';
import { downloadDocument, FILES_API, post } from './common';
import { StatusPill } from './StatusPill';

interface PersonFile {
  person: FilePerson;
  documents: EmployeeDocument[];
  types: DocumentType[];
  equipment: HeldDevice[];
  events: FileEvent[];
}

/** One person's file: every kind of document with its state, the attached files, their equipment and the history. */
export function PersonPage() {
  const { id = '' } = useParams();
  const { data, error, reload } = useApi<PersonFile>(`${FILES_API}&view=person&id=${encodeURIComponent(id)}`);
  const [open, setOpen] = useState<{ typeId: string | null; document: EmployeeDocument | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const person = data?.person;
  const progress = person && completeness(person);
  usePageHead(person?.name, person && [person.jobTitle, person.department, person.left ? 'former employee' : progress!.total ? `${progress!.done} of ${progress!.total} documents valid` : null].filter(Boolean).join(' · '));

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data || !person) return <Loading />;

  const run = async (body: Record<string, unknown>, done: string) => {
    try {
      await post(body);
      toast.success(done);
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    }
    reload();
  };
  const download = async (document: EmployeeDocument) => {
    setBusy(document.id);
    try {
      await downloadDocument(document);
    } catch (e) {
      toast.error('The file was not downloaded', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (document: EmployeeDocument, name: string) => {
    if (await askConfirm(`Delete ${name}?\n\nThe file ${document.fileName} is deleted for good.`, { confirmLabel: 'Delete', danger: true })) await run({ action: 'delete', id: document.id }, 'Document deleted');
  };
  const card = () =>
    downloadHandoverCard({ person: person.name, jobTitle: person.jobTitle, date: null, items: data.equipment, accessories: '', remarks: '' }).catch((e: Error) => toast.error('The protocol was not made', e.message));

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex items-center gap-2">
          <FolderLock size={16} className="shrink-0 text-[#CC1F1F]" />
          <h2 className="text-sm font-semibold text-gray-900">Documents</h2>
          <Button className="ml-auto" onClick={() => setOpen({ typeId: null, document: null })}><Plus size={16} />Add</Button>
        </CardHeader>
        <ul className="divide-y divide-gray-100">
          {data.types.map((type) => {
            const status = person.statuses.find((s) => s.typeId === type.id)!;
            const documents = data.documents.filter((d) => d.typeId === type.id);
            const current = currentDocument(documents);
            return (
              <li key={type.id} aria-label={type.name} className="px-4 py-3 sm:px-6">
                <div className="flex items-center gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <h3 className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{type.name}</h3>
                    <StatusPill status={status} />
                  </div>
                  <ActionsMenu label={`Actions for ${type.name}`} actions={[
                    { label: 'Add a document', onSelect: () => setOpen({ typeId: type.id, document: null }) },
                    status.state === 'not-needed'
                      ? { label: 'Needed again', onSelect: () => void run({ action: 'needed', userId: person.id, typeId: type.id, needed: true }, 'Saved') }
                      : { label: 'Not needed for this person', onSelect: () => void run({ action: 'needed', userId: person.id, typeId: type.id, needed: false }, 'Marked as not needed') },
                  ]} />
                </div>
                {documents.length > 0 && (
                  <ul className="mt-2 space-y-2">
                    {documents.map((d) => (
                      <li key={d.id} aria-label={d.fileName} className="flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-gray-900 [overflow-wrap:anywhere]">{d.note || d.fileName}</p>
                          <p className="text-xs text-gray-500">
                            {[d.signedOn && `dated ${formatDay(d.signedOn)}`, d.validUntil ? `valid until ${formatDay(d.validUntil)}` : 'no end date', d !== current && 'earlier document'].filter(Boolean).join(' · ')}
                          </p>
                          <p className="text-xs text-gray-500">{[extensionOf(d.fileName).toUpperCase(), formatSize(d.size), `added ${formatDay(d.addedAt)}`, d.addedBy].filter(Boolean).join(' · ')}</p>
                        </div>
                        <Button variant="secondary" aria-label={`Download ${d.fileName}`} isLoading={busy === d.id} onClick={() => void download(d)}>
                          {busy !== d.id && <Download size={16} />}<span className="hidden sm:inline">Download</span>
                        </Button>
                        <ActionsMenu label={`Actions for ${d.fileName}`} actions={[
                          { label: 'Edit or replace', onSelect: () => setOpen({ typeId: d.typeId, document: d }) },
                          { label: 'Delete', danger: true, onSelect: () => void remove(d, type.name) },
                        ]} />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card>
        <CardHeader className="flex items-center gap-2">
          <MonitorSmartphone size={16} className="shrink-0 text-[#CC1F1F]" />
          <h2 className="text-sm font-semibold text-gray-900">Company equipment</h2>
        </CardHeader>
        <CardBody className="space-y-3">
          {!data.equipment.length ? <p className="text-sm text-gray-500">No equipment is registered to this person.</p> : (
            <>
              <ul aria-label="Company equipment" className="space-y-1 text-sm text-gray-900">
                {data.equipment.map((e) => <li key={e.id} className="[overflow-wrap:anywhere]">{e.model} <span className="text-xs text-gray-500">{[TYPE_NAMES[e.type], e.code].filter(Boolean).join(' · ')}</span></li>)}
              </ul>
              <Button variant="secondary" onClick={() => void card()}><Download size={16} />Handover protocol to sign</Button>
              <p className="text-xs text-gray-500">Print it, sign it together and add the scan above.</p>
            </>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader className="flex items-center gap-2">
          <History size={16} className="shrink-0 text-[#CC1F1F]" />
          <h2 className="text-sm font-semibold text-gray-900">History</h2>
        </CardHeader>
        {!data.events.length ? <EmptyState>Nothing yet.</EmptyState> : (
          <ul aria-label="History" className="divide-y divide-gray-100">
            {data.events.map((e) => (
              <li key={e.id} className="px-4 py-2.5 text-sm sm:px-6">
                <p className="text-gray-900 [overflow-wrap:anywhere]"><span className="font-medium">{EVENT_NAMES[e.action] ?? e.action}</span>: {e.document}</p>
                <p className="text-xs text-gray-500">{[formatDayTime(e.createdAt), e.actor].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {open && <DocumentDialog userId={person.id} types={data.types} typeId={open.typeId} document={open.document} onClose={() => setOpen(null)} onSaved={() => { toast.success(open.document ? 'Saved' : 'Document added'); setOpen(null); reload(); }} />}
    </div>
  );
}
