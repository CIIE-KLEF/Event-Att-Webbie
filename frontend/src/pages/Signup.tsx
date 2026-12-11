import { useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { AuthShell } from '../components/layout/AuthShell';
import { request, ApiRequestError } from '../lib/api';
import { Turnstile, type TurnstileHandle } from '../components/common/Turnstile';

const signupSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().min(2, 'Enter your full name'),
  dept: z.string().min(2, 'Enter your branch'),
  studentId: z.string().min(1, 'Enter your student ID'),
  year: z.string().min(1, 'Enter your year'),
  phone: z
    .string()
    .min(7, 'Enter a valid phone number')
    .regex(/^[0-9+\-\s]+$/, 'Digits, spaces, + and - only')
});
type SignupInput = z.infer<typeof signupSchema>;

export function SignupPage() {

  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const captcha = useRef<TurnstileHandle>(null);

  const {
    register,
    handleSubmit,
    formState: { errors }
  } = useForm<SignupInput>({
    resolver: zodResolver(signupSchema),
    defaultValues: { email: '', password: '', name: '', dept: '', studentId: '', year: '', phone: '' }
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    try {
      await request('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({ ...values, turnstileToken: captcha.current?.getToken() })
      });
      // The bot-check token is single-use, so sign in on the login page.
      toast.success('Account created. Sign in to continue.');
      navigate('/login');
    } catch (err) {
      const message = err instanceof ApiRequestError ? err.message : 'Could not create your account.';
      toast.error(message);
      captcha.current?.reset();
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <AuthShell>
      <div className="flex items-center gap-2 text-[12px] font-semibold text-accent-600">
        <span className="h-px w-6 bg-accent-600" aria-hidden="true" />
        New student account
      </div>
      <h1 className="mt-4 font-display text-[30px] leading-tight tracking-tight">Create account</h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
        Use your institutional email. Your details appear on every request you send.
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="signup-name" className="label">Full name</label>
            <Input id="signup-name" {...register('name')} aria-invalid={!!errors.name} />
            {errors.name && <p className="field-error">{errors.name.message}</p>}
          </div>
          <div>
            <label htmlFor="signup-email" className="label">Email</label>
            <Input id="signup-email" type="email" autoComplete="email" {...register('email')} aria-invalid={!!errors.email} />
            {errors.email && <p className="field-error">{errors.email.message}</p>}
          </div>
          <div>
            <label htmlFor="signup-password" className="label">Password</label>
            <Input id="signup-password" type="password" autoComplete="new-password" {...register('password')} aria-invalid={!!errors.password} />
            {errors.password && <p className="field-error">{errors.password.message}</p>}
          </div>
          <div>
            <label htmlFor="signup-branch" className="label">Branch</label>
            <Input id="signup-branch" placeholder="Computer Science" {...register('dept')} aria-invalid={!!errors.dept} />
            {errors.dept && <p className="field-error">{errors.dept.message}</p>}
          </div>
          <div>
            <label htmlFor="signup-id" className="label">Student ID</label>
            <Input id="signup-id" {...register('studentId')} aria-invalid={!!errors.studentId} />
            {errors.studentId && <p className="field-error">{errors.studentId.message}</p>}
          </div>
          <div>
            <label htmlFor="signup-year" className="label">Year</label>
            <Input id="signup-year" placeholder="3rd year" {...register('year')} aria-invalid={!!errors.year} />
            {errors.year && <p className="field-error">{errors.year.message}</p>}
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="signup-phone" className="label">Phone number</label>
            <Input id="signup-phone" type="tel" {...register('phone')} aria-invalid={!!errors.phone} />
            {errors.phone && <p className="field-error">{errors.phone.message}</p>}
          </div>
        </div>

        <Turnstile ref={captcha} action="signup" />
      <Button type="submit" size="lg" className="w-full" disabled={submitting}>
          {submitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>

      <div className="mt-6 border-t border-line pt-5 text-[12.5px]">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-accent-600 underline-offset-4 hover:underline">
          Sign in
        </Link>
      </div>
    </AuthShell>
  );
}
