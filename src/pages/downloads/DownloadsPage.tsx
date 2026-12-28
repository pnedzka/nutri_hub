import { useState } from 'react';
import { Download, FileArchive, FileImage, FileSpreadsheet, FileText, Plus, Presentation, Search, type LucideIcon } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { extensionOf, formatSize, groupDownloads, searchDownloads, type DownloadFile } from '../../../shared/downloads.ts';
import { formatDay } from '../../../shared/format.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Input } from '../../components/Input';
import { PageHeader } from '../../components/PageHeader';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { DOWNLOADS_API, FileDialog } from './FileDialog';

const ICONS: [LucideIcon, string[]][] = [
  [FileSpreadsheet, ['xls', 'xlsx', 'xlt', 'xltx', 'ods', 'csv']],
  [Presentation, ['ppt', 'pptx', 'pot', 'potx', 'odp']],
  [FileImage, ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'eps', 'ai', 'psd', 'indd', 'heic', 'tif', 'tiff']],
  [FileArchive, ['zip']],
];
const iconOf = (extension: string) => ICONS.find(([, extensions]) => extensions.includes(extension))?.[0] ?? FileText;

/**
 * Downloads (/downloads, Paweł 28.12.2026): company files everyone may download, e.g. the letterhead, by category.
 * Administrators and people with "Manage downloads" add, replace and delete them here. The search is in the address, so
 * the AI Assistant can link to a file.
 */
export function DownloadsPage() {
  const { data, error, reload } = useApi<{ files: DownloadFile[]; canManage: boolean }>(DOWNLOADS_API);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(() => params.get('q') ?? '');
  const [open, setOpen] = useState<{ file: DownloadFile | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const files = data?.files ?? [];
  const groups = groupDownloads(searchDownloads(files, query));
  const categories = groupDownloads(files.filter((f) => f.category)).map((g) => g.title);

  const download = async (file: DownloadFile) => {
    setBusy(file.id);
    try {
      const { url } = await api<{ url: string }>(`${DOWNLOADS_API}&view=file&id=${file.id}`);
      // Storage sends it as an attachment with the file's own name, so the page stays.
      window.location.assign(url);
    } catch (e) {
      toast.error('The file was not downloaded', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (file: DownloadFile) => {
    if (!(await askConfirm(`Delete ${file.title}?\n\nNobody will be able to download it any more.`))) return;
    try {
      await api(DOWNLOADS_API, { method: 'POST', body: { action: 'delete', id: file.id } });
      toast.success('File deleted');
    } catch (e) {
      toast.error('Not deleted', (e as Error).message);
    }
    reload();
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Downloads" icon={Download} actions={data?.canManage && <Button onClick={() => setOpen({ file: null })}><Plus size={16} />Add a file</Button>}>
        Company files for everyone: the letterhead, templates, logos and forms.
      </PageHeader>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {files.length > 0 && (
        <Input id="downloads-search" type="search" aria-label="Search files" placeholder="Search files…" leftIcon={<Search size={16} />} value={query}
          onChange={(e) => { setQuery(e.target.value); setParams(e.target.value.trim() ? { q: e.target.value.trim() } : {}, { replace: true }); }} />
      )}
      {data && !groups.length && <EmptyState card>{files.length ? 'Nothing matches.' : data.canManage ? 'No files yet. Add the first one.' : 'No files yet.'}</EmptyState>}
      {groups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h2 className="mb-2 text-sm font-semibold text-gray-900 [overflow-wrap:anywhere]">{group.title}</h2>
          <Card>
            <ul className="divide-y divide-gray-100">
              {group.files.map((file) => {
                const extension = extensionOf(file.fileName);
                const Icon = iconOf(extension);
                return (
                  <li key={file.id} aria-label={file.title} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                    <Icon size={22} className="hidden shrink-0 text-gray-400 sm:block" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{file.title}</p>
                      {file.description && <p className="whitespace-pre-line text-sm text-gray-600 [overflow-wrap:anywhere]">{file.description}</p>}
                      <p className="text-xs text-gray-500">{[extension.toUpperCase(), formatSize(file.size), formatDay(file.fileAt), data?.canManage && file.fileBy].filter(Boolean).join(' · ')}</p>
                    </div>
                    <Button variant="secondary" aria-label={`Download ${file.title}`} isLoading={busy === file.id} onClick={() => void download(file)}>
                      {busy !== file.id && <Download size={16} />}<span className="hidden sm:inline">Download</span>
                    </Button>
                    {data?.canManage && (
                      <ActionsMenu label={`Actions for ${file.title}`} actions={[
                        { label: 'Edit or replace', onSelect: () => setOpen({ file }) },
                        { label: 'Delete', danger: true, onSelect: () => void remove(file) },
                      ]} />
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>
      ))}
      {open && <FileDialog file={open.file} categories={categories} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); toast.success(open.file ? 'Saved' : 'File added'); reload(); }} />}
    </div>
  );
}
