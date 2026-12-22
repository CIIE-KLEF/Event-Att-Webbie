import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { AuthShell } from '../components/layout/AuthShell';
import { useAuth } from '../hooks/useAuth';
import { roleHome } from '../lib/roles';

export function MfaChallengePage() {
  const { profile } = useAuth();
  const ticket = sessionStorage.getItem('mfaTicket') || '';
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ticket) {
      toast.error('Your sign-in session expired. Please sign in again.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await request<{ mfaToken: string }>('/api/auth/mfa/challenge', {
        method: 'POST',
        body: JSON.stringify({ ticket, code })
      });
      sessionStorage.setItem('mfaToken', result.mfaToken);
      sessionStorage.removeItem('mfaTicket');
      window.location.href = roleHome(profile?.role);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Verification failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell>
      <div className="flex items-center gap-2 text-[12px] font-semibold text-accent-600">
        <span className="h-px w-6 bg-accent-600" aria-hidden="true" />
        Two-factor check
      </div>
      <h1 className="mt-4 font-display text-[30px] leading-tight tracking-tight">Confirm it is you</h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
        {useRecovery
          ? 'Enter one of the recovery codes you saved during setup.'
          : 'Enter the 6-digit code from your authenticator app.'}
      </p>

      {!ticket ? (
        <div className="mt-6 border border-line bg-muted/40 p-4 text-[13px]">
          <p>The sign-in session has ended.</p>
          <Link to="/login" className="mt-2 inline-block font-medium text-accent-600 hover:underline">
            Sign in again
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-8 space-y-5">
          <div>
            <label htmlFor="mfa-code" className="label">
              {useRecovery ? 'Recovery code' : 'Authenticator code'}
            </label>
            <Input
              id="mfa-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={useRecovery ? 'XXXX-XXXX' : '123456'}
              inputMode={useRecovery ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              autoFocus
            />
          </div>
          <Button type="submit" size="lg" className="w-full" disabled={submitting || code.trim().length < 6}>
            {submitting ? 'Checking…' : 'Verify and continue'}
          </Button>
          <button
            type="button"
            className="w-full text-center text-[12.5px] font-medium text-accent-600 hover:underline"
            onClick={() => {
              setUseRecovery((v) => !v);
              setCode('');
            }}
          >
            {useRecovery ? 'Use an authenticator code' : 'Use a recovery code'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
