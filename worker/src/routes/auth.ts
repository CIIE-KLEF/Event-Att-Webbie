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
import { getCounsellor } from '../services/approvals';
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

function emailAllowed(env: Env, email: string): boolean {
  const allowed = (env.ALLOWED_SELF_SIGNUP_DOMAIN || '').toLowerCase().replace(/^@/, '');
  if (!allowed) return false;
  const domain = email.split('@')[1] || '';
  return domain === allowed || domain.endsWith(`.${allowed}`);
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

// First signup: email + password + name + student details.
auth.post('/signup', authRateLimiter, zValidator('json', StudentRegisterSchema), async (c) => {
  if (c.env.FEATURE_STUDENT_SELF_SIGNUP !== 'true') {
    return errorResponse(c, 403, 'SELF_SIGNUP_DISABLED', 'Self registration is currently disabled. Please contact an administrator.');
  }
  const body = c.req.valid('json');

  if (!emailAllowed(c.env, body.email)) {
    return errorResponse(c, 403, 'DOMAIN_NOT_ALLOWED', 'Registration is restricted to your institutional email domain.');
  }
  if (!(await verifyTurnstile(c.env, body.turnstileToken))) {
    return errorResponse(c, 400, 'CAPTCHA_FAILED', 'Bot verification failed. Please try again.');
  }

  const supabase = getSupabase(c.env);

  const { data: existing } = await supabase
    .from('profiles')
    .select('id')
    .eq('email', body.email)
    .maybeSingle();
  if (existing) {
    return errorResponse(c, 409, 'EMAIL_EXISTS', 'An account with this email already exists. Please sign in.');
  }

  const { data: userData, error: userErr } = await supabase.auth.admin.createUser({
    email: body.email,
    password: body.password,
    email_confirm: true
  });

  if (userErr || !userData?.user) {
    const msg = userErr?.message?.toLowerCase().includes('already') 
      ? 'An account with this email already exists. Please sign in.'
      : 'Could not create the account. Please try again.';
    return errorResponse(c, 400, 'REGISTRATION_FAILED', msg);
  }

  const { error: profileErr } = await supabase.from('profiles').insert({
    id: userData.user.id,
    role: 'student',
    status: 'active',
    name: body.name,
    dept: body.dept,
    student_id: body.studentId,
    year: body.year,
    phone: body.phone,
    email: body.email
  });

  if (profileErr) {
    await supabase.auth.admin.deleteUser(userData.user.id);
    return errorResponse(c, 500, 'PROFILE_CREATION_FAILED', 'Could not create your student profile.');
  }

  await logAudit(c.env, userData.user.id, 'SELF_REGISTRATION', 'profiles', userData.user.id, null, {
    role: 'student',
    name: body.name,
    dept: body.dept
  });

  return c.json({ message: 'Account created. You can sign in now.' }, 201);
});

auth.get('/me', requireAuth, async (c) => {
  const profile = c.get('profile');
  const user = c.get('authUser');

  let counsellorName: string | null = null;
  let counsellorCallSign: string | null = null;
  if (profile.role === 'student') {
    const counsellor = await getCounsellor(c.env, profile);
    if (counsellor) {
      counsellorName = counsellor.name;
      counsellorCallSign = counsellor.display_name || counsellor.name;
    }
  }

  return c.json({
    profile: {
      ...profile,
      email: profile.email || user.email,
      counsellor_name: counsellorName,
      counsellor_call_sign: counsellorCallSign
    },
    requestId: requestId(c)
  });
});

export default auth;
