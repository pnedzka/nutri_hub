import { useState } from 'react';
import { cleanDownload, cleanFile, DOWNLOAD_EXTENSIONS, formatSize, titleFrom, type DownloadFile } from '../../../shared/downloads.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Textarea } from '../../components/Field';
import { FileButton } from '../../components/FileButton';
import { Input } from '../../components/Input';
import { ErrorNote } from '../../components/States';
import { api } from '../../lib/api';
import { supabase } from '../../lib/supabase';

export const DOWNLOADS_API = '/api/people?resource=downloads';

/** Sends the file straight to storage with a one-time link; saving the entry attaches it. */
async function upload(file: File): Promise<{ path: string; fileName: string }> {
  const { fileName, size } = cleanFile({ fileName: file.name, size: file.size });
  const { path, token } = await api<{ path: string; token: string }>(DOWNLOADS_API, { method: 'POST', body: { action: 'upload', fileName, size } });
  const { error } = await supabase!.storage.from('downloads').uploadToSignedUrl(path, token, file, { contentType: file.type || 'application/octet-stream' });
  if (error) throw new Error('The file was not uploaded. Check your connection and try again.');
  return { path, fileName };
}

/** A new file, or the name, description, category and (optionally) a new version of one on the list. */
export function FileDialog({ file, categories, onClose, onSaved }: { file: DownloadFile | null; categories: string[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ title: file?.title ?? '', description: file?.description ?? '', category: file?.category ?? '' });
  const [chosen, setChosen] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const choose = ([next]: File[]) => {
    if (!next) return;
    try {
      cleanFile({ fileName: next.name, size: next.size });
    } catch (e) {
      return setError((e as Error).message);
    }
    setError('');
    // The suggested name follows the file until someone types their own.
    setForm((f) => (!f.title.trim() || (chosen && f.title === titleFrom(chosen.name)) ? { ...f, title: titleFrom(next.name) } : f));
    setChosen(next);
  };
  const save = async () => {
    setError('');
    if (!file && !chosen) return setError('Choose a file.');
    setBusy(true);
    try {
      const values = cleanDownload(form);
      await api(DOWNLOADS_API, { method: 'POST', body: { action: 'save', file: values, ...(file && { id: file.id }), ...(chosen && { upload: await upload(chosen) }) } });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const shown = chosen ? { name: chosen.name, size: chosen.size } : file ? { name: file.fileName, size: file.size } : null;

  return (
    <Dialog title={file ? 'Edit or replace the file' : 'Add a file'} onClose={() => !busy && onClose()} footer={
      <>
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" form="download-form" isLoading={busy}>{file ? 'Save' : 'Add'}</Button>
      </>
    }>
      <form id="download-form" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">File</p>
          <FileButton label="File" accept={DOWNLOAD_EXTENSIONS.map((e) => `.${e}`).join(',')} disabled={busy} onFiles={choose}>{file && !chosen ? 'Replace the file' : chosen ? 'Change file' : 'Choose file'}</FileButton>
          <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{shown ? `${shown.name} · ${formatSize(shown.size)}` : 'A document, spreadsheet, presentation, picture or ZIP, 50 MB at most.'}</p>
        </div>
        <Input id="download-title" label="Name" autoComplete="off" maxLength={120} value={form.title} onChange={set('title')} />
        <Input id="download-category" label="Category (optional)" autoComplete="off" maxLength={60} list="download-categories" placeholder="e.g. Letterhead, Logos, Forms" value={form.category} onChange={set('category')} />
        <datalist id="download-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        <Textarea id="download-description" label="Description (optional)" rows={2} maxLength={500} value={form.description} onChange={set('description')} />
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  );
}
