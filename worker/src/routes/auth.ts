import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { LoginSchema, PasswordResetRequestSchema, StudentRegisterSchema, PasswordUpdateSchema } from '@cii/shared';
import { getSupabase, createAuthClient } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { errorResponse, requestId } from '../utils/response';
import {
  requireAuth,
  checkLoginLock,
  registerLoginFailure,
  resetLoginFailures
} from '../middleware/auth';
import type { Env } from '../config';

const auth = new Hono<{ Bindings: Env }>();

const authRateLimiter = rateLimit({ max: 10, windowSeconds: 60 });

async function verifyTurnstile(env: Env, token: string | undefined): Promise<boolean> {
  if (!token || !env.TURNSTILE_SECRET_KEY) return true; // Unconfigured -> open (documented)
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token })
    });
    const data = (await res.json()) as { success: boolean };
    return data.success;
  } catch {
    return false;
  }
}

auth.post('/login', authRateLimiter, zValidator('json', LoginSchema), async (c) => {
  const body = c.req.valid('json');
  const ip = c.req.header('CF-Connecting-IP') || 'unknown';

  const lock = await checkLoginLock(c.env, body.email);
  if (lock.locked) {
    return errorResponse(c, 429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Account locked for 15 minutes.');
  }

  if (!(await verifyTurnstile(c.env, body.turnstileToken))) {
    return errorResponse(c, 400, 'CAPTCHA_FAILED', 'Bot verification failed. Please try again.');
  }

  const supabase = createAuthClient(c.env);
  const { data, error } = await supabase.auth.signInWithPassword({
    email: body.email,
    password: body.password
  });

  if (error || !data.session) {
    await registerLoginFailure(body.email);
    await logAudit(c.env, '', 'LOGIN_FAILURE', 'auth', body.email, null, { ip_hash: ip });
    return errorResponse(c, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  await resetLoginFailures(body.email);
  await logAudit(c.env, data.user.id, 'LOGIN_SUCCESS', 'auth', data.user.id, null, { ip_hash: ip });

  return c.json({
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at,
    user: { id: data.user.id, email: data.user.email }
  });
});

auth.post('/refresh', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { refreshToken?: string } | null;
  if (!body?.refreshToken) {
    return errorResponse(c, 400, 'INVALID_PAYLOAD', 'refreshToken is required.');
  }
  const supabase = createAuthClient(c.env);
  const { data, error } = await supabase.auth.refreshSession({ refresh_token: body.refreshToken });
  if (error || !data.session) {
    return errorResponse(c, 401, 'REFRESH_FAILED', 'Session refresh failed. Please log in again.');
  }
  return c.json({
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at
  });
});

auth.post('/reset-password', authRateLimiter, zValidator('json', PasswordResetRequestSchema), async (c) => {
  const body = c.req.valid('json');
  if (!(await verifyTurnstile(c.env, body.turnstileToken))) {
    return errorResponse(c, 400, 'CAPTCHA_FAILED', 'Bot verification failed. Please try again.');
  }
  // Intentionally does not reveal whether the account exists
  const supabase = getSupabase(c.env);
  const appUrl = c.env.APP_URL || (c.env.CORS_ALLOWED_ORIGINS || '').split(',')[0] || new URL(c.req.url).origin;
  await supabase.auth.resetPasswordForEmail(body.email, {
    redirectTo: `${appUrl.replace(/\/$/, '')}/reset-password`
  });
  return c.json({ message: 'If the account exists, a reset email has been sent.' });
});

auth.post('/change-password', requireAuth, zValidator('json', PasswordUpdateSchema), async (c) => {
  const body = c.req.valid('json');
  const user = c.get('authUser');
  const supabase = getSupabase(c.env);
  const { error } = await supabase.auth.updateUser({ password: body.password });
  if (error) {
    return errorResponse(c, 400, 'PASSWORD_UPDATE_FAILED', 'Could not update the password.');
  }
  await logAudit(c.env, user.id, 'PASSWORD_CHANGE', 'auth', user.id, null, null, c.req.header('CF-Connecting-IP') || '');
  return c.json({ message: 'Password updated.' });
});

auth.post('/register', authRateLimiter, zValidator('json', StudentRegisterSchema), async (c) => {
  if (c.env.FEATURE_STUDENT_SELF_SIGNUP !== 'true') {
    return errorResponse(c, 403, 'SELF_SIGNUP_DISABLED', 'Self registration is currently disabled. Please contact an administrator.');
  }
  const body = c.req.valid('json');
  const allowedDomain = (c.env.ALLOWED_SELF_SIGNUP_DOMAIN || '').toLowerCase();
  if (!allowedDomain || !body.email.endsWith(`@${allowedDomain}`)) {
    return errorResponse(c, 403, 'DOMAIN_NOT_ALLOWED', 'Registration is restricted to your institutional email domain.');
  }
  if (!(await verifyTurnstile(c.env, body.turnstileToken))) {
    return errorResponse(c, 400, 'CAPTCHA_FAILED', 'Bot verification failed. Please try again.');
  }

  const supabase = getSupabase(c.env);
  const { data, error } = await supabase.auth.signUp({
    email: body.email,
    password: body.password,
    options: {
      data: { name: body.name, dept: body.dept, role: 'student' }
    }
  });
  if (error || !data.user) {
    return errorResponse(c, 400, 'REGISTRATION_FAILED', 'Could not create the account.');
  }

  // Provision profile (service role bypasses RLS)
  await supabase.from('profiles').insert({
    id: data.user.id,
    role: 'student',
    status: 'active',
    name: body.name,
    dept: body.dept
  });

  await logAudit(c.env, data.user.id, 'SELF_REGISTRATION', 'profile', data.user.id, null, { role: 'student' });
  return c.json({ message: 'Account created. Please verify your email to continue.' });
});

auth.get('/me', requireAuth, async (c) => {
  return c.json({ profile: c.get('profile'), requestId: requestId(c) });
});

export default auth;
