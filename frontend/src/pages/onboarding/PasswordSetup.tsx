import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { AuthShell } from '../../components/layout/AuthShell';

const rules = [
  { test: (v: string) => v.length >= 12, label: 'At least 12 characters' },
  { test: (v: string) => /[a-z]/.test(v) && /[A-Z]/.test(v), label: 'Small and capital letters' },
  { test: (v: string) => /[0-9]/.test(v), label: 'At least one number' },
  { test: (v: string) => /[^A-Za-z0-9]/.test(v), label: 'At least one symbol' }
];

export function PasswordSetupPage() {
  const { profile, loading } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!profile) {
      navigate('/login', { replace: true });
      return;
    }
    if (profile.role === 'faculty' && !profile.must_change_password) {
      navigate('/onboarding/mfa', { replace: true });
    }
  }, [loading, profile, navigate]);

  const allOk = rules.every((r) => r.test(password));
  const matches = password.length > 0 && password === confirmPassword;
  const different = password.length > 0 && password !== currentPassword;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!allOk || !matches || !different) return;
    setSubmitting(true);
    try {
      await request('/api/onboarding/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, password, confirmPassword })
      });
      // A password change ends the old session. Open a fresh one with the new
      // password before the MFA step.
      if (profile?.email) {
        const { error } = await supabase.auth.signInWithPassword({
          email: profile.email,
          password
        });
        if (error) {
          toast.error('Password saved. Please sign in again.');
          navigate('/login', { replace: true });
          return;
        }
      }
      queryClient.invalidateQueries();
      toast.success('Password saved. Now set up your authenticator.');
      navigate('/onboarding/mfa', { replace: true });
      setTimeout(() => window.location.reload(), 200);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not save the password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell>
      <div className="flex items-center gap-2 text-[12px] font-semibold text-accent-600">
        <span className="h-px w-6 bg-accent-600" aria-hidden="true" />
        Step 1 of 2 · Password
      </div>
      <h1 className="mt-4 font-display text-[30px] leading-tight tracking-tight">Create your password</h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
        Your temporary password works once. Choose a permanent password to open your dashboard.
      </p>

      <form onSubmit={submit} className="mt-7 space-y-4" noValidate>
        <div>
          <label htmlFor="current-password" className="label">Temporary password</label>
          <Input
            id="current-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="new-password" className="label">New password</label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="confirm-password" className="label">Confirm new password</label>
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
          {confirmPassword && !matches && <p className="field-error">The passwords do not match.</p>}
          {password && !different && <p className="field-error">Do not reuse the temporary password.</p>}
        </div>

        <ul className="space-y-1 border border-line bg-muted/30 p-3 text-[12.5px]">
          {rules.map((rule) => (
            <li key={rule.label} className={rule.test(password) ? 'text-success' : 'text-muted-foreground'}>
              {rule.test(password) ? '✓' : '•'} {rule.label}
            </li>
          ))}
        </ul>

        <Button type="submit" size="lg" className="w-full" disabled={submitting || !allOk || !matches || !different}>
          {submitting ? 'Saving…' : 'Save password and continue'}
        </Button>
      </form>
    </AuthShell>
  );
}
