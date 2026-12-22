import { useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useAuth } from '../hooks/useAuth';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { PasswordInput } from '../components/ui/password-input';
import { Captcha, type CaptchaHandle } from '../components/common/Captcha';
import { AuthShell } from '../components/layout/AuthShell';
import { ApiRequestError, request } from '../lib/api';
import { roleHome } from '../lib/roles';

const loginSchema = z.object({
  email: z.string().email('Please enter a valid institutional email address'),
  password: z.string().min(8, 'Password must be at least 8 characters')
});
type LoginInput = z.infer<typeof loginSchema>;

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [submitting, setSubmitting] = useState(false);
  const captcha = useRef<CaptchaHandle>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');

  // Asks the server once the email is typed. Only decides whether to show the code box.
  async function checkMfa(email: string) {
    if (!z.string().email().safeParse(email).success) return setNeedsCode(false);
    try {
      const r = await request<{ mfaRequired: boolean }>('/api/auth/mfa-required', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
      setNeedsCode(r.mfaRequired);
    } catch {
      setNeedsCode(false);
    }
  }

  const {
    register,
    handleSubmit,
    formState: { errors }
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' }
  });

  const onSubmit = handleSubmit(async (values) => {
    if (needsCode && code.trim().length < 6) {
      toast.error('Enter the code from your authenticator app, or a recovery code.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await login(values.email, values.password, captcha.current?.answer() ?? { captchaId: "", captchaAnswer: "" });

      // Code box shown: finish the second factor here. Otherwise the /mfa page still handles it.
      if (result.mfaRequired && needsCode && result.mfaTicket) {
        const ok = await request<{ mfaToken: string }>('/api/auth/mfa/challenge', {
          method: 'POST',
          body: JSON.stringify({ ticket: result.mfaTicket, code: code.trim() })
        });
        sessionStorage.setItem('mfaToken', ok.mfaToken);
        sessionStorage.removeItem('mfaTicket');
        window.location.href = roleHome(result.role);
        return;
      }

      if (result.onboardingRequired === 'password') {
        toast.info('Create a permanent password to continue.');
        navigate('/onboarding/password', { replace: true });
        return;
      }
      if (result.onboardingRequired === 'mfa') {
        toast.info('Set up two-factor authentication to continue.');
        navigate('/onboarding/mfa', { replace: true });
        return;
      }
      if (result.mfaRequired) {
        navigate('/mfa', { replace: true });
        return;
      }

      toast.success('Signed in successfully.');
      navigate(roleHome(result.role), { replace: true });
    } catch (err) {
      const message =
        err instanceof ApiRequestError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : 'Login failed. Please check your credentials.';
      toast.error(message);
      captcha.current?.refresh();
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <AuthShell>
      <div className="flex items-center gap-2 text-[12px] font-semibold text-accent-600">
        <span className="h-px w-6 bg-accent-600" aria-hidden="true" />
        Student records office
      </div>
      <h1 className="mt-4 font-display text-[30px] leading-tight tracking-tight">Sign in</h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
        Use your institutional email and password to continue.
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
        <div>
          <label htmlFor="email" className="label">
            Email address
          </label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@ciie.edu.in"
            {...register('email', { onBlur: (e) => checkMfa(e.target.value) })}
            aria-invalid={!!errors.email}
          />
          {errors.email && <p className="field-error">{errors.email.message}</p>}
        </div>

        <div>
          <label htmlFor="password" className="label">
            Password
          </label>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            {...register('password')}
            aria-invalid={!!errors.password}
          />
          {errors.password && <p className="field-error">{errors.password.message}</p>}
        </div>

        <Captcha ref={captcha} />
        {needsCode && (
          <div>
            <label htmlFor="login-mfa-code" className="label">Authenticator code</label>
            <Input
              id="login-mfa-code"
              autoComplete="one-time-code"
              placeholder="123456 or a recovery code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      <div className="mt-6 space-y-3 border-t border-line pt-5 text-[12.5px]">
        <div className="flex items-center justify-between">
          <Link to="/forgot-password" className="font-medium text-accent-600 underline-offset-4 hover:underline">
            Forgot your password?
          </Link>
          <Link to="/signup" className="font-medium text-accent-600 underline-offset-4 hover:underline">
            New student? Create account
          </Link>
        </div>
      </div>
    </AuthShell>
  );
}
