import { useEffect, useState } from 'react';
import { PenLine } from 'lucide-react';
import type { SignatureChoices, SignaturePerson } from '../../shared/signatureProfile.ts';
import { api } from '../lib/api';
import { signaturePhotoUrl } from '../lib/signaturePhoto';
import { supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { Button } from './Button';
import { Card, CardBody, CardHeader } from './Card';
import { SignatureEditor } from './SignatureEditor';
import { ErrorNote, Loading } from './States';

interface SignatureView {
  person: SignaturePerson;
  choices: SignatureChoices;
  photoMissing: boolean;
}

const BASE = '/api/people?resource=signature';

/**
 * E-mail signature of an account (My profile; User management → Edit with `userId`): preview, corrections, saving.
 * The Intranet adds it below the e-mails it sends as this person (Recruitment); "Copy signature" puts it into a mail
 * program.
 */
export function SignatureCard({ userId, own = !userId }: { userId?: string; own?: boolean }) {
  const toast = useToast();
  const [view, setView] = useState<SignatureView | null>(null);
  const [choices, setChoices] = useState<SignatureChoices>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const path = userId ? `${BASE}&user=${encodeURIComponent(userId)}` : BASE;

  useEffect(() => {
    let live = true;
    (async () => {
      let next = await api<SignatureView>(path);
      // One's own profile photo gets its public copy for signatures here (only the person may write their folder).
      if (own && next.photoMissing && supabase) {
        const { data } = await supabase.auth.getSession();
        const id = data.session?.user.id;
        if (id && (await signaturePhotoUrl(supabase, id).catch(() => null))) next = await api<SignatureView>(path);
      }
      return next;
    })().then(
      (next) => {
        if (!live) return;
        setView(next);
        setChoices(next.choices);
        setError(null);
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : 'Could not load the signature.'),
    );
    return () => {
      live = false;
    };
  }, [path, own]);

  const dirty = view !== null && JSON.stringify(choices) !== JSON.stringify(view.choices);
  const save = async () => {
    setSaving(true);
    try {
      const saved = await api<SignatureView>(BASE, { method: 'PUT', body: { id: userId, choices } });
      setView(saved);
      setChoices(saved.choices);
      toast.success('Signature saved');
    } catch (e) {
      toast.error('Could not save the signature', e instanceof Error ? e.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <PenLine size={16} className="text-[#CC1F1F]" />
        <h2 className="text-sm font-semibold text-gray-900">E-mail signature</h2>
      </CardHeader>
      <CardBody className="space-y-4">
        <p className="text-sm text-gray-600">
          Made from the contact details above. The Intranet adds it below the e-mails it sends as {own ? 'you' : 'this person'}, e.g. to candidates.
        </p>
        {view ? (
          <>
            <SignatureEditor person={view.person} choices={choices} onChange={setChoices} copy={own} />
            <div className="flex flex-wrap justify-end gap-2">
              {dirty && (
                <Button type="button" variant="ghost" onClick={() => setChoices(view.choices)}>
                  Undo changes
                </Button>
              )}
              <Button type="button" onClick={() => void save()} isLoading={saving} disabled={!dirty}>
                Save signature
              </Button>
            </div>
          </>
        ) : error ? (
          <ErrorNote>{error}</ErrorNote>
        ) : (
          <Loading />
        )}
      </CardBody>
    </Card>
  );
}
