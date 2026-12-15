import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { AuthShell } from '../components/layout/AuthShell';
import { request, ApiRequestError } from '../lib/api';
import { Captcha, type CaptchaHandle } from '../components/common/Captcha';

const emailSchema = z.object({
  email: z.string().email('Please enter a valid email address')
});
type EmailInput = z.infer<typeof emailSchema>;

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const captcha = useRef<CaptchaHandle>(null);
  const {
    register,
    handleSubmit,
    formState: { errors }
  } = useForm<EmailInput>({
    resolver: zodResolver(emailSchema)
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await request('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email: values.email, ...captcha.current?.answer() })
      });
      setSent(true);
      toast.success('If the account exists, a reset email has been sent.');
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'CAPTCHA_FAILED') {
        toast.error(err.message);
        captcha.current?.refresh();
        return;
      }
      setSent(true);
      toast.info('If the account exists, a reset email has been sent.');
    }
  });

  return (
    <AuthShell>
      <div className="flex items-center gap-2 text-[12px] font-semibold text-accent-600">
        <span className="h-px w-6 bg-accent-600" aria-hidden="true" />
        Account recovery
      </div>
      <h1 className="mt-4 font-display text-[30px] leading-tight tracking-tight">Reset your password</h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
        Enter your institutional email. We will send a reset link if the account exists.
      </p>

      {sent ? (
        <div className="mt-8 border border-line bg-card p-6">
          <p className="font-display text-lg">Check your inbox</p>
          <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
            A reset link has been sent to your institutional email address. The link expires after
            one hour.
          </p>
          <Link
            to="/login"
            className="mt-4 inline-block text-[13px] font-semibold text-accent-600 underline-offset-4 hover:underline"
          >
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
          <div>
            <label htmlFor="reset-email" className="label">
              Email address
            </label>
            <Input
              id="reset-email"
              type="email"
              autoComplete="email"
              placeholder="you@ciie.edu.in"
              {...register('email')}
              aria-invalid={!!errors.email}
            />
            {errors.email && <p className="field-error">{errors.email.message}</p>}
          </div>
          <Captcha ref={captcha} />
          <Button type="submit" size="lg" className="w-full">
            Send reset link
          </Button>
        </form>
      )}

      <div className="mt-6 border-t border-line pt-5 text-[12.5px]">
        <Link to="/login" className="font-medium text-accent-600 underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </div>
    </AuthShell>
  );
}
