import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { askConfirm } from '../lib/confirm';
import { supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { Button } from './Button';
import { Card, CardBody, CardHeader } from './Card';
import { Pill } from './Pill';

/**
 * My profile → Two-step verification (shared/mfa.ts): on for every administrator; anyone else may turn it on (and off).
 * The authenticator lives in Supabase Auth; a lost phone is reset by an administrator in User management.
 */
export function TwoStepCard() {
  const isAdmin = useAuth((s) => s.user?.role === 'admin');
  const startMfaSetup = useAuth((s) => s.startMfaSetup);
  const toast = useToast();
  const [factorId, setFactorId] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.mfa.listFactors().then(({ data }) => setFactorId(data?.totp[0]?.id ?? null));
  }, []);

  const turnOff = async () => {
    if (!supabase || !factorId) return;
    if (!(await askConfirm('Turn off two-step verification?', { confirmLabel: 'Turn off', danger: true }))) return;
    setBusy(true);
    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (error) return toast.error('Could not turn off two-step verification', error.message);
    setFactorId(null);
    toast.success('Two-step verification is off');
  };

  if (factorId === undefined) return null;
  return (
    <section aria-labelledby="two-step-card">
      <Card>
        <CardHeader className="flex items-center gap-2">
          <ShieldCheck size={16} className="text-[#CC1F1F]" />
          <h2 id="two-step-card" className="text-sm font-semibold text-gray-900">Two-step verification</h2>
          <span className="ml-auto">
            <Pill tone={factorId ? 'green' : 'muted'}>{factorId ? 'On' : 'Off'}</Pill>
          </span>
        </CardHeader>
        <CardBody className="space-y-3">
          <p className="text-sm text-gray-600">
            {factorId
              ? isAdmin
                ? 'Every sign-in needs a code from your authenticator app. Required for administrators.'
                : 'Every sign-in needs a code from your authenticator app.'
              : 'Add a code from your phone to every sign-in, so a stolen password is not enough to open your account.'}
          </p>
          {!factorId && (
            <Button onClick={startMfaSetup}>Turn on</Button>
          )}
          {factorId && !isAdmin && (
            <Button variant="secondary" isLoading={busy} onClick={() => void turnOff()}>Turn off</Button>
          )}
        </CardBody>
      </Card>
    </section>
  );
}
