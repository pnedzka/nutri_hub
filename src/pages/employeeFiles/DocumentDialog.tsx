import { useState } from 'react';
import { cleanDocument, cleanEmployeeFile, FILE_EXTENSIONS, type DocumentType, type EmployeeDocument } from '../../../shared/employeeFiles.ts';
import { formatSize } from '../../../shared/downloads.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Select } from '../../components/Field';
import { FileButton } from '../../components/FileButton';
import { Input } from '../../components/Input';
import { ErrorNote } from '../../components/States';
import { supabase } from '../../lib/supabase';
import { post } from './common';

/** Sends the file straight to storage with a one-time link; saving the document attaches it. */
async function upload(file: File): Promise<{ path: string; fileName: string }> {
  const { fileName, size } = cleanEmployeeFile({ fileName: file.name, size: file.size });
  const { path, token } = await post<{ path: string; token: string }>({ action: 'upload', fileName, size });
  const { error } = await supabase!.storage.from('employee-files').uploadToSignedUrl(path, token, file, { contentType: file.type || 'application/octet-stream' });
  if (error) throw new Error('The file was not uploaded. Check your connection and try again.');
  return { path, fileName };
}

/** A new document of a person, or the details and (optionally) the file of one that is there. */
export function DocumentDialog({ userId, name, types, typeId, document, onClose, onSaved }: { userId: string; name: string; types: DocumentType[]; typeId: string | null; document: EmployeeDocument | null; onClose: () => void; onSaved: () => void }) {
  const noEndFor = (id: string) => types.find((t) => t.id === id)?.expires === false;
  const [form, setForm] = useState(() => {
    const id = document?.typeId ?? typeId ?? '';
    return { typeId: id, note: document?.note ?? '', signedOn: document?.signedOn ?? '', validUntil: document?.validUntil ?? '', noEnd: document ? document.validUntil === null : noEndFor(id) };
  });
  const [chosen, setChosen] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const choose = ([next]: File[]) => {
    if (!next) return;
    try {
      cleanEmployeeFile({ fileName: next.name, size: next.size });
    } catch (e) {
      return setError((e as Error).message);
    }
    setError('');
    setChosen(next);
  };
  const save = async (element: HTMLFormElement) => {
    setError('');
    if (!document && !chosen) return setError('Choose a file.');
    // A date typed only in part has an empty value: without this it would be saved as "no date".
    if ([...element.querySelectorAll<HTMLInputElement>('input[type="date"]')].some((i) => i.validity.badInput)) return setError('Enter full dates.');
    setBusy(true);
    try {
      cleanDocument(form);
      await post({ action: 'save', userId, document: form, ...(document && { id: document.id }), ...(chosen && { upload: await upload(chosen) }) });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const shown = chosen ? { name: chosen.name, size: chosen.size } : document ? { name: document.fileName, size: document.size } : null;

  return (
    <Dialog title={`${document ? 'Edit the document' : 'Add a document'}: ${name}`} onClose={() => !busy && onClose()} footer={
      <>
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" form="document-form" isLoading={busy}>{document ? 'Save' : 'Add'}</Button>
      </>
    }>
      <form id="document-form" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(e.currentTarget); }}>
        <Select id="document-type" label="Kind" value={form.typeId} onChange={(e) => set({ typeId: e.target.value, ...(!document && !form.validUntil && { noEnd: noEndFor(e.target.value) }) })}>
          <option value="">Choose</option>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">File</p>
          <FileButton label="File" accept={FILE_EXTENSIONS.map((e) => `.${e}`).join(',')} disabled={busy} onFiles={choose}>{document && !chosen ? 'Replace the file' : chosen ? 'Change file' : 'Choose file'}</FileButton>
          <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{shown ? `${shown.name} · ${formatSize(shown.size)}` : 'A scan (PDF), a photo or a Word document, 25 MB at most.'}</p>
        </div>
        <Input id="document-signed" label="Date of the document (optional)" type="date" value={form.signedOn} onChange={(e) => set({ signedOn: e.target.value })} />
        <div className="space-y-2">
          <Input id="document-until" label="Valid until" type="date" value={form.noEnd ? '' : form.validUntil} disabled={form.noEnd} onChange={(e) => set({ validUntil: e.target.value })} />
          <label className="flex min-h-9 items-center gap-2 text-sm text-gray-700 pointer-coarse:min-h-11">
            <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={form.noEnd} onChange={(e) => set({ noEnd: e.target.checked })} />
            No end date
          </label>
        </div>
        <Input id="document-note" label="Note (optional)" autoComplete="off" maxLength={200} placeholder="e.g. Annex 2" value={form.note} onChange={(e) => set({ note: e.target.value })} />
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  );
}
