import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { cleanCode } from '../../shared/mfa.ts';
import { Button } from '../components/Button';
import { Card, CardBody } from '../components/Card';
import { Footer } from '../components/Footer';
import { Input } from '../components/Input';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { useToast } from '../lib/toast';
import { ErrorNote } from '../components/States';

interface Setup {
  factorId: string;
  qr: string;
  secret: string;
}

/** Supabase's answer to a wrong or late code, in plain words. */
function codeError(message: string): string {
  return /invalid|expired|totp/i.test(message)
    ? 'That code did not work. Enter the current code from the app (check that the time on your phone is set automatically).'
    : message;
}

/**
 * Two-step verification (shared/mfa.ts): after the password, administrators set up an authenticator app once
 * ("enroll") and then enter its 6-digit code at every sign-in ("verify"); so does anyone who turned it on in My profile.
 */
export function MfaPage() {
  const { user, mfa, mfaOptional, mfaDone, signOut } = useAuth();
  const toast = useToast();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Once only: React StrictMode runs effects twice, and each enrolment creates a new secret.
  const started = useRef(false);
  const enrolling = mfa === 'enroll';

  useEffect(() => {
    if (!supabase || started.current) return;
    started.current = true;
    const auth = supabase.auth.mfa;
    void (async () => {
      const { data: factors, error: listError } = await auth.listFactors();
      if (listError) return setError(listError.message);
      if (!enrolling) {
        const verified = factors.totp[0];
        if (!verified) return setError('No authenticator found for your account. Ask an administrator to reset two-step verification.');
        setFactorId(verified.id);
        return;
      }
      // An earlier set-up that was never finished would block a new one.
      for (const factor of factors.all.filter((f) => f.factor_type === 'totp' && f.status === 'unverified')) await auth.unenroll({ factorId: factor.id });
      const { data, error: enrollError } = await auth.enroll({
        factorType: 'totp',
        issuer: 'Nutri Partners Intranet',
        friendlyName: `Authenticator ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      });
      if (enrollError || !data) return setError(enrollError?.message ?? 'Could not start the set-up.');
      setSetup({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
      setFactorId(data.id);
    })().catch((e: Error) => setError(e.message));
  }, [enrolling]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = cleanCode(code);
    if (!clean) return setError('Enter the 6 digits from the app.');
    if (!supabase || !factorId) return;
    setBusy(true);
    setError(null);
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: clean });
    setBusy(false);
    if (verifyError) return setError(codeError(verifyError.message));
    if (enrolling) toast.success('Two-step verification is on');
    mfaDone();
  };

  return (
    <div className="min-h-screen flex flex-col">
      <div className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-sm">
          <div className="flex flex-col items-center mb-8">
            <img src="/logo.png" alt="Nutri Partners" width={180} height={35} />
            <p className="mt-3 text-sm text-gray-500">Intranet</p>
          </div>
          <Card>
            <CardBody className="py-6">
              <form onSubmit={submit} className="space-y-4">
                <div>
                  <h1 className="flex items-center gap-2 text-base font-semibold text-gray-900">
                    <ShieldCheck size={18} className="text-[#CC1F1F]" />
                    {enrolling ? 'Set up two-step verification' : 'Two-step verification'}
                  </h1>
                  <p className="mt-1 text-sm text-gray-500 break-all">{user?.email}</p>
                </div>
                {enrolling ? (
                  <div className="space-y-3 text-sm text-gray-600">
                    <p>
                      {mfaOptional
                        ? 'Protect your account with a code from your phone at every sign-in.'
                        : 'Administrator accounts must confirm every sign-in with a code from a phone.'}{' '}
                      Install an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password), scan the code and enter the 6 digits it shows.
                    </p>
                    {setup ? (
                      <>
                        <img src={setup.qr} alt="QR code for the authenticator app" width={180} height={180} className="mx-auto rounded-lg border border-gray-100 bg-white p-2" />
                        <details className="text-xs text-gray-500">
                          <summary className="cursor-pointer">Can't scan? Enter the key by hand</summary>
                          <code className="mt-2 block break-all rounded bg-gray-50 px-2 py-1 font-mono text-gray-800" data-testid="mfa-secret">{setup.secret}</code>
                        </details>
                      </>
                    ) : (
                      !error && <p className="text-xs text-gray-500">Preparing the code…</p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-gray-600">Enter the 6-digit code from your authenticator app.</p>
                )}
                <Input
                  label="Code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9 ]*"
                  maxLength={7}
                  autoFocus={!enrolling}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="tracking-[0.3em]"
                />
                {error && <ErrorNote>{error}</ErrorNote>}
                <Button type="submit" className="w-full" isLoading={busy} disabled={!factorId}>
                  {enrolling ? 'Turn on and continue' : 'Continue'}
                </Button>
                {mfaOptional ? (
                  <button type="button" className="w-full text-xs text-gray-500 hover:text-gray-700" onClick={mfaDone}>
                    Not now
                  </button>
                ) : (
                  <button type="button" className="w-full text-xs text-gray-500 hover:text-gray-700" onClick={() => void signOut()}>
                    Cancel and sign out
                  </button>
                )}
                {!enrolling && <p className="text-xs text-gray-500 text-center">Lost your phone? Ask an administrator to reset two-step verification.</p>}
              </form>
            </CardBody>
          </Card>
        </div>
      </div>
      <Footer appName="Intranet" hubUrl="" links={false} />
    </div>
  );
}
