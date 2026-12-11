import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { request } from '../lib/api';

const emailSchema = z.object({
  email: z.string().email('Please enter a valid email address')
});
type EmailInput = z.infer<typeof emailSchema>;

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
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
        body: JSON.stringify({ email: values.email })
      });
      setSent(true);
      toast.success('If the account exists, a reset email has been sent.');
    } catch {
      setSent(true);
      toast.info('If the account exists, a reset email has been sent.');
    }
  });

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-center">Reset your password</CardTitle>
          <CardDescription className="text-center">
            Enter your institutional email and we will send you a reset link.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sent ? (
            <div className="space-y-3 text-center">
              <p className="text-sm text-muted-foreground">Check your inbox for the reset link.</p>
              <Link to="/login" className="text-sm text-primary-600 hover:underline">
                Back to sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4" noValidate>
              <div>
                <label htmlFor="reset-email" className="mb-1 block text-sm font-medium">
                  Email address
                </label>
                <Input
                  id="reset-email"
                  type="email"
                  placeholder="you@ciie.edu.in"
                  {...register('email')}
                  aria-invalid={!!errors.email}
                />
                {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>}
              </div>
              <Button type="submit" className="w-full">
                Send reset link
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
