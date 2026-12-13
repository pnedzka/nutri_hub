import { useState, type FormEvent } from 'react';
import { cleanSettings } from '../../../shared/recruitment.ts';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { ErrorNote } from '../../components/States';
import { useToast } from '../../lib/toast';
import { dateTime } from '../contracts/common';
import { Section } from '../contracts/ui';
import { post, useSetup } from './common';
import { TemplatesSection } from './TemplatesSection';

/** How long the data is kept (GDPR) and the state of reading join@ (Recruitment administration). */
export function RecruitmentSettingsPage() {
  const { setup, reload } = useSetup();
  const toast = useToast();
  const [form, setForm] = useState({ ...setup.settings });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mailbox = setup.mailbox;

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      cleanSettings(form);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setBusy(true);
    try {
      await post({ action: 'settings', ...form });
      toast.success('Settings saved');
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const number = (key: keyof typeof form, label: string, hint: string) => (
    <div>
      <Input label={label} type="number" inputMode="numeric" min={1} value={String(form[key])} onChange={(e) => setForm({ ...form, [key]: Number.parseInt(e.target.value, 10) || 0 })} className="text-base sm:text-sm" />
      <p className="mt-1 text-xs text-gray-500">{hint}</p>
    </div>
  );

  return (
    <div className="space-y-4">
      <Section title="Keeping the data (GDPR)">
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {number('retentionMonths', 'Months to keep', 'After the candidate is hired or rejected, or the position closed. A spontaneous application counts from the day it came.')}
            {number('consentMonths', 'Months with consent', 'When the candidate agreed to future recruitments.')}
            {number('otherDays', 'Days for other e-mails', 'E-mails to join@ that are not applications.')}
          </div>
          {error && <ErrorNote>{error}</ErrorNote>}
          <Button type="submit" isLoading={busy} className="min-h-11 sm:min-h-0">
            Save
          </Button>
          <p className="text-xs text-gray-500">The data is deleted every night when its time is up; a week before, the bell tells Recruitment administration. Deletions are recorded without the candidates' data.</p>
        </form>
      </Section>
      <TemplatesSection />
      <Section title="Reading join@">
        <div className="space-y-1 text-sm text-gray-700">
          <p>
            {mailbox.configured
              ? 'join@nutripartners.co is read every 2 hours on working days (8:00–18:00); on Monday everything since the last reading.'
              : 'Not set up yet: the password of join@ (RECRUITMENT_IMAP_PASSWORD) is missing in the Intranet’s settings on Vercel.'}
          </p>
          {mailbox.lastRunAt && (
            <p className="text-gray-500">
              Last read {dateTime(mailbox.lastRunAt)}: {mailbox.lastImported} new.
            </p>
          )}
          {mailbox.lastError && <ErrorNote>{mailbox.lastError}</ErrorNote>}
        </div>
      </Section>
    </div>
  );
}
