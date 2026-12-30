import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePageHead } from '../../lib/breadcrumbs';
import { cleanUpload, type PracujResult } from '../../../shared/recruitment.ts';
import { advertTitle, readPracujPackage, type PackageApplication } from '../../../shared/pracujPackage.ts';
import { Button } from '../../components/Button';
import { Select } from '../../components/Field';
import { FileButton } from '../../components/FileButton';
import { Input } from '../../components/Input';
import { ErrorNote } from '../../components/States';
import { useToast } from '../../lib/toast';
import { uploadTo } from '../contracts/common';
import { Section } from '../contracts/ui';
import { post, useSetup } from './common';

/** Applications sent at the same time. */
const PARALLEL = 4;
const people = (n: number) => `${n} application${n === 1 ? '' : 's'}`;

const isOk = (f: { name: string; bytes: Uint8Array }) => {
  try {
    return Boolean(cleanUpload({ fileName: f.name, size: f.bytes.length }));
  } catch {
    return false;
  }
};

async function send(a: PackageApplication, offer: string, positionId: string | null): Promise<void> {
  const files = a.files.filter(isOk);
  const application = {
    pracujId: a.pracujId, firstName: a.firstName, lastName: a.lastName, email: a.email, phone: a.phone, location: a.location, text: a.text, appliedAt: a.appliedAt,
    offer, files: files.map((f) => ({ fileName: f.name, size: f.bytes.length })),
  };
  const { uploads } = await post<{ uploads: { fileName: string; signedUrl: string }[] }>({ action: 'pracuj', step: 'candidate', application, positionId });
  for (const u of uploads) {
    const file = files.find((f) => f.name.trim() === u.fileName);
    if (file) await uploadTo(u.signedUrl, new File([file.bytes], file.name, { type: file.mime }));
  }
  await post({ action: 'pracuj', step: 'saved', application });
}

/**
 * The package downloaded in Strefa Pracuj.pl ("Pobierz kandydatów", 30.12.2026): read here in the browser, then sent one
 * application at a time. The same package can be imported again: applications taken before are left out.
 */
export function PracujImport() {
  const { setup, reload } = useSetup();
  const navigate = useNavigate();
  const toast = useToast();
  usePageHead('Import from Pracuj.pl');
  const [found, setFound] = useState<{ all: PackageApplication[]; fresh: PackageApplication[] } | null>(null);
  const [offer, setOffer] = useState('');
  const [positionId, setPositionId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  async function open(file: File | undefined) {
    if (!file) return;
    setError('');
    setFound(null);
    setBusy('Reading the file…');
    try {
      const all = readPracujPackage(new Uint8Array(await file.arrayBuffer()));
      const { ids } = await post<{ ids: number[] }>({ action: 'pracuj', step: 'new', ids: all.map((a) => a.pracujId) });
      const fresh = new Set(ids);
      setFound({ all, fresh: all.filter((a) => fresh.has(a.pracujId)) });
      setOffer(advertTitle(file.name));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!found) return;
    setError('');
    const queue = [...found.fresh];
    const failed: PackageApplication[] = [];
    let done = 0;
    let reason = '';
    const progress = () => setBusy(`Importing ${done} of ${found.fresh.length}…`);
    progress();
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        for (let a = queue.shift(); a; a = queue.shift()) {
          try {
            await send(a, offer.trim(), positionId || null);
            done++;
          } catch (e) {
            failed.push(a);
            reason = (e as Error).message;
          }
          progress();
        }
      }),
    );
    let merged = 0;
    try {
      // One step writes as many summaries as fit in its time; the next reading of join@ also writes the ones left.
      for (let last = Infinity; done > 0; ) {
        setBusy('AI is reading the CVs…');
        const r = await post<PracujResult>({ action: 'pracuj', step: 'finish' });
        merged += r.merged;
        if (!r.waiting || !r.summarised || r.waiting >= last) break;
        last = r.waiting;
      }
    } catch {
      toast.error('Not all summaries are ready', 'The applications are saved. The rest will be written with the next reading of join@.');
    }
    setBusy('');
    reload();
    if (failed.length) {
      setFound({ all: found.all, fresh: failed });
      setError(`${people(failed.length)} could not be imported: ${reason} The others are saved. Press Import to try these again.`);
      return;
    }
    toast.success(`${people(done)} imported from Pracuj.pl`, merged ? `${merged} joined to a card of the same person.` : undefined);
    navigate('/recruitment');
  }

  const noCv = found?.fresh.filter((a) => !a.files.some(isOk)).length ?? 0;
  return (
    <form onSubmit={submit} className="space-y-4">
      <Section title="File from Pracuj.pl">
        <div className="space-y-4 text-sm text-gray-700">
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              Open the candidates of a job advert in{' '}
              <a className="link" href="https://strefa.pracuj.pl" target="_blank" rel="noreferrer">
                Strefa Pracuj.pl
              </a>{' '}
              and choose “Pobierz kandydatów”.
            </li>
            <li>Choose the downloaded ZIP file here. Applications imported before are left out.</li>
          </ol>
          <FileButton label="ZIP file from Pracuj.pl" accept=".zip,application/zip" disabled={Boolean(busy)} onFiles={(files) => void open(files[0])}>
            Choose the ZIP file
          </FileButton>
          {found && (
            <p role="status">
              <strong>{people(found.all.length)}</strong> in the file, <strong>{found.fresh.length} new</strong>
              {noCv > 0 ? `, ${noCv} without a CV that can be opened` : ''}.
            </p>
          )}
        </div>
      </Section>
      {found && found.fresh.length > 0 && (
        <Section title="Job advert">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Applies for" value={offer} maxLength={200} onChange={(e) => setOffer(e.target.value)} required className="text-base sm:text-sm" />
            <Select id="pracuj-position" label="Position" value={positionId} onChange={(e) => setPositionId(e.target.value)} className="text-base sm:text-sm">
              <option value="">No position</option>
              {setup.positions
                .filter((p) => p.open)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
            </Select>
          </div>
        </Section>
      )}
      <p className="text-xs text-gray-500">After the import delete the ZIP file from your computer: it holds personal data (GDPR).</p>
      {error && <ErrorNote>{error}</ErrorNote>}
      {busy && <p className="text-sm text-gray-600" role="status">{busy} Keep this page open.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => navigate('/recruitment')} disabled={Boolean(busy)}>
          Cancel
        </Button>
        <Button type="submit" isLoading={Boolean(busy)} disabled={!found?.fresh.length} className="min-h-11 sm:min-h-0">
          {found?.fresh.length ? `Import ${people(found.fresh.length)}` : 'Import'}
        </Button>
      </div>
    </form>
  );
}
