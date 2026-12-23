import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePageHead } from '../../lib/breadcrumbs';
import { MAX_FILES, MAX_FILE_MB, cleanCandidate, cleanUpload, RecruitmentError } from '../../../shared/recruitment.ts';
import { Button } from '../../components/Button';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { ErrorNote } from '../../components/States';
import { Section } from '../contracts/ui';
import { post, uploadFiles, useSetup } from './common';
import { X } from 'lucide-react';
import { FileButton } from '../../components/FileButton';

/** A candidate added by hand (e.g. from LinkedIn or a recommendation), with the CV; Claude writes the summary. */
export function CandidateForm() {
  const { setup } = useSetup();
  const navigate = useNavigate();
  usePageHead('Add candidate');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [positionId, setPositionId] = useState('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      cleanCandidate({ fullName, email, phone });
      if (files.length > MAX_FILES) throw new RecruitmentError(`Add at most ${MAX_FILES} files.`);
      for (const f of files) cleanUpload({ fileName: f.name, size: f.size });
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    try {
      setBusy('Saving…');
      const { id } = await post<{ id: string }>({ action: 'create', fullName, email, phone, positionId: positionId || null, note });
      if (files.length) {
        setBusy('Uploading files…');
        await uploadFiles(id, files);
      }
      setBusy('AI is reading the CV…');
      await post({ action: 'summarise', id }).catch(() => undefined);
      navigate(`/recruitment/${id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy('');
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Section title="Candidate">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Name" value={fullName} onChange={(e) => setFullName(e.target.value)} required className="text-base sm:text-sm" />
          <Select id="candidate-position" label="Position" value={positionId} onChange={(e) => setPositionId(e.target.value)} className="text-base sm:text-sm">
            <option value="">Spontaneous application</option>
            {setup.positions
              .filter((p) => p.open)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
          </Select>
          <Input label="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="text-base sm:text-sm" />
          <Input label="Phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="text-base sm:text-sm" />
        </div>
        <div className="mt-4 space-y-4">
          <Textarea id="candidate-note" label="Where the candidate comes from (optional)" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. LinkedIn, recommended by …" className="text-base sm:text-sm" />
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">CV and other files</p>
            <FileButton
              label="CV and other files"
              multiple
              accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.jpg,.jpeg,.png,.webp"
              onFiles={(added) => setFiles((now) => [...now, ...added])}
            >
              Add files
            </FileButton>
            {files.length > 0 && (
              <ul className="divide-y divide-gray-100 text-sm">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${f.name}`}
                      onClick={() => setFiles((now) => now.filter((_, j) => j !== i))}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center text-gray-400 hover:text-red-600"
                    >
                      <X size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-gray-500">PDF, Word, ODT, RTF, TXT or photos, up to {MAX_FILE_MB} MB each.</p>
          </div>
        </div>
      </Section>
      <p className="text-xs text-gray-500">Add only people who sent you their CV for a recruitment. Their data is deleted after the time set in Recruitment (GDPR).</p>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => navigate('/recruitment')} disabled={Boolean(busy)}>
          Cancel
        </Button>
        <Button type="submit" isLoading={Boolean(busy)} className="min-h-11 sm:min-h-0">
          {busy || 'Add candidate'}
        </Button>
      </div>
    </form>
  );
}
