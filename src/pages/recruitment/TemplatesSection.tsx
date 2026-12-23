import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { STATUS_LABELS, cleanTemplate, type CandidateStatus, type MailTemplate } from '../../../shared/recruitment.ts';
import { Button } from '../../components/Button';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { ErrorNote } from '../../components/States';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { Section } from '../contracts/ui';
import { post, useSetup } from './common';

type Draft = { id?: string; name: string; subject: string; body: string; setsStatus: CandidateStatus | '' };

/** The templates of e-mails to candidates (Recruitment administration). */
export function TemplatesSection() {
  const { setup, reload } = useSetup();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const edit = (t?: MailTemplate) => {
    setError('');
    setDraft(t ? { id: t.id, name: t.name, subject: t.subject, body: t.body, setsStatus: t.setsStatus ?? '' } : { name: '', subject: '', body: 'Hi {first_name},\n\n\n\nBest regards,\n{sender}\nNutri Partners', setsStatus: '' });
  };

  async function save() {
    if (!draft) return;
    const data = { ...draft, setsStatus: draft.setsStatus || null };
    try {
      cleanTemplate(data);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setBusy('save');
    try {
      await post({ action: 'template.save', ...data });
      toast.success('Template saved');
      setDraft(null);
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function remove(t: MailTemplate) {
    if (!(await askConfirm(`Delete the template "${t.name}"? E-mails sent with it stay in the candidates' history.`))) return;
    setBusy(t.id);
    try {
      await post({ action: 'template.delete', id: t.id });
      reload();
    } catch (e) {
      toast.error('Not deleted', (e as Error).message);
    } finally {
      setBusy('');
    }
  }

  return (
    <Section
      title="E-mail templates"
      aside={
        !draft && (
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => edit()}>
            <Plus size={14} />
            New template
          </Button>
        )
      }
    >
      {draft ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Input label="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="text-base sm:text-sm" />
          <Input label="Subject" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} className="text-base sm:text-sm" />
          <Textarea
            id="template-body"
            label="E-mail"
            rows={10}
            value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            className="text-base sm:text-sm"
            hint="{first_name} = the candidate's first name, {position} = the position (without the city), {sender} = the person who sends it."
          />
          <Select id="template-status" label="After sending, set the status" value={draft.setsStatus} onChange={(e) => setDraft({ ...draft, setsStatus: e.target.value as CandidateStatus | '' })} className="text-base sm:text-sm">
            <option value="">Do not change</option>
            {(['screening', 'interview', 'offer', 'hired', 'rejected'] as const).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" isLoading={busy === 'save'} className="min-h-11 sm:min-h-0">
              Save
            </Button>
          </div>
        </form>
      ) : setup.templates.length ? (
        <ul className="divide-y divide-gray-100">
          {setup.templates.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900">{t.name}</p>
                <p className="truncate text-xs text-gray-500">
                  {t.subject}
                  {t.setsStatus ? ` · sets ${STATUS_LABELS[t.setsStatus]}` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => edit(t)}>
                  <Pencil size={14} />
                  Edit
                </Button>
                <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-0" aria-label={`Delete ${t.name}`} isLoading={busy === t.id} onClick={() => remove(t)}>
                  {busy !== t.id && <Trash2 size={14} />}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500">No templates yet.</p>
      )}
    </Section>
  );
}
