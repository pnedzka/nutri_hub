import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { strFromU8, unzipSync } from 'fflate';
import { RECRUITMENT_API, docxText, filesForPreview, previewKind, type CandidateFile } from '../../../shared/recruitment.ts';
import { Button } from '../../components/Button';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { chipClass } from '../../lib/chip';
import { MAX_PAGES, drawPdf } from '../../lib/pdfPages';
import { Section } from '../contracts/ui';

/**
 * The CV on the candidate's card, shown at once (30.12.2026, Paweł's request): the newest CV first, the other files one
 * click away. PDFs are drawn page by page, photos shown as they are, Word and ODT as text. A preview is noted in the
 * history like opening the file, once a day for a person.
 */
export function CvPreview({ files, onOpen }: { files: CandidateFile[]; onOpen: (id: string) => void }) {
  const ordered = filesForPreview(files);
  const [chosen, setChosen] = useState<string | null>(null);
  const file = ordered.find((f) => f.id === chosen) ?? ordered[0];
  return (
    <Section
      title="CV"
      aside={
        file && (
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => onOpen(file.id)}>
            <ExternalLink size={14} />
            Open in a new tab
          </Button>
        )
      }
    >
      {ordered.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="File to show">
          {ordered.map((f) => (
            <button key={f.id} type="button" aria-pressed={f.id === file.id} onClick={() => setChosen(f.id)} className={`${chipClass(f.id === file.id)} max-w-full`}>
              <span className="truncate">{f.name}</span>
            </button>
          ))}
        </div>
      )}
      {file ? <FileView key={file.id} file={file} /> : <EmptyState>No CV on this card. Add it under Files.</EmptyState>}
    </Section>
  );
}

function FileView({ file }: { file: CandidateFile }) {
  const kind = previewKind(file.mime);
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'done' | 'failed'>(kind ? 'loading' : 'done');
  const [text, setText] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [pages, setPages] = useState(0);
  const { id, name } = file;

  useEffect(() => {
    if (!kind) return;
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      const { url } = await api<{ url: string }>(`${RECRUITMENT_API}&view=file&preview=1&id=${encodeURIComponent(id)}`, { signal });
      if (kind === 'image') {
        if (!signal.aborted) setImage(url);
        return;
      }
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`file ${response.status}`);
      const data = new Uint8Array(await response.arrayBuffer());
      if (kind === 'pdf') {
        const drawn = await drawPdf(data, holder.current!, name, signal);
        if (!signal.aborted) setPages(drawn.pages);
      } else {
        const read = kind === 'text' ? strFromU8(data) : officeText(data);
        if (!read.trim()) throw new Error('no text');
        if (!signal.aborted) setText(read);
      }
      if (!signal.aborted) setState('done');
    })().catch(() => {
      if (!signal.aborted) setState('failed');
    });
    return () => controller.abort();
  }, [id, name, kind]);

  if (!kind) return <EmptyState>This type of file has no preview. Open it in a new tab.</EmptyState>;
  if (state === 'failed') return <ErrorNote>The preview could not be shown. Open the file in a new tab.</ErrorNote>;
  return (
    <>
      <div tabIndex={0} role="region" aria-label={`Preview of ${name}`} className="max-h-[70dvh] overflow-y-auto rounded-lg border border-gray-200 bg-gray-100 lg:max-h-[calc(100dvh-15rem)]">
        {state === 'loading' && !pages && <Loading label="Loading the CV…" />}
        <div ref={holder} className="space-y-2" />
        {image && <img src={image} alt={name} className="block w-full" onLoad={() => setState('done')} onError={() => setState('failed')} />}
        {text !== null && <p className="whitespace-pre-wrap break-words bg-white p-4 text-sm text-gray-900">{text}</p>}
      </div>
      {pages > MAX_PAGES && (
        <p className="mt-2 text-xs text-gray-500">
          The first {MAX_PAGES} of {pages} pages. Open the file to see the rest.
        </p>
      )}
      {kind === 'office' && text !== null && <p className="mt-2 text-xs text-gray-500">Only the text, without the layout. Open the file to see it as it was sent.</p>}
    </>
  );
}

/** The text of a DOCX or ODT. */
function officeText(data: Uint8Array): string {
  const zip = unzipSync(data, { filter: (f) => f.name === 'word/document.xml' || f.name === 'content.xml' });
  const xml = zip['word/document.xml'] ?? zip['content.xml'];
  return xml ? docxText(strFromU8(xml).replace(/<\/text:(p|h)>/g, '</w:p>')) : '';
}
