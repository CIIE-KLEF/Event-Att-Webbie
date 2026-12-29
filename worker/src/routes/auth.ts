import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { EmailCheckSchema, LoginSchema, PasswordResetRequestSchema, StudentRegisterSchema, PasswordUpdateSchema, MfaChallengeSchema } from '@cii/shared';
import { getSupabase, createAuthClient } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { createCaptcha, verifyCaptcha } from '../services/captcha';
import { errorResponse, requestId } from '../utils/response';
import {
  requireAuth,
  checkLoginLock,
  registerLoginFailure,
  resetLoginFailures
} from '../middleware/auth';
import { getCounsellor } from '../services/approvals';
import { cleanupOrphanLogin } from '../services/removal';
import { getEffectivePermissions } from '../services/permissions';
import {
  normalizeRecoveryCode,
  sha256Hex,
  signSessionToken,
  verifySessionToken,
  verifyTotpCode
} from '../services/mfa';
import type { Env } from '../config';

const auth = new Hono<{ Bindings: Env }>();

const authRateLimiter = rateLimit({ max: 10, windowSeconds: 60 });

// Typed-text check shown on login, signup and password reset.
// Only tells the login page whether to ask for an authenticator code. Login still requires the code.
auth.post('/mfa-required', authRateLimiter, zValidator('json', EmailCheckSchema), async (c) => {
  const { email } = c.req.valid('json');
  const { data } = await getSupabase(c.env).from('profiles').select('role, mfa_enabled').eq('email', email).maybeSingle();
  return c.json({ mfaRequired: data?.role === 'faculty' && data.mfa_enabled === true });
});

auth.get('/captcha', rateLimit({ max: 30, windowSeconds: 60 }), async (c) => {
  c.header('Cache-Control', 'no-store');
  const { id, svg, saved } = createCaptcha(c.env);
  c.executionCtx.waitUntil(saved);
  return c.json({ id, svg });
});

// ALLOWED_SELF_SIGNUP_DOMAIN may list several domains: "ciie.edu.in,gmail.com".
function emailAllowed(env: Env, email: string): boolean {
  const allowed = (env.ALLOWED_SELF_SIGNUP_DOMAIN || '')
    .toLowerCase()
    .split(',')
    .map((d) => d.trim().replace(/^@/, ''))
    .filter(Boolean);
  const domain = email.split('@')[1] || '';
  return allowed.some((d) => domain === d || domain.endsWith(`.${d}`));
}

auth.post('/login', authRateLimiter, zValidator('json', LoginSchema), async (c) => {
  const body = c.req.valid('json');
  if (!(await verifyCaptcha(c.env, body.captchaId, body.captchaAnswer))) {
    return errorResponse(c, 400, 'CAPTCHA_FAILED', 'The characters did not match. Try again with the new image.');
  }
  const ip = c.req.header('CF-Connecting-IP') || 'unknown';

  const lock = await checkLoginLock(c.env, body.email, ip);
  if (lock.locked) {
    return errorResponse(c, 429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again in 5 minutes.');
  }


  const supabase = createAuthClient(c.env);
  const { data, error } = await supabase.auth.signInWithPassword({
    email: body.email,
    password: body.password
  });

  if (error || !data.session) {
    await registerLoginFailure(c.env, body.email, ip);
    const email = body.email.trim().toLowerCase();
    // Tell the user whether the account exists or only the password is wrong.
    const { data: account } = await getSupabase(c.env)
      .from('profiles')
      .select('id, status')
      .eq('email', email)
      .maybeSingle();
    const notFound = !account;
    const code = notFound ? 'ACCOUNT_NOT_FOUND' : 'INVALID_PASSWORD';
    const message = notFound
      ? 'No account was found for this email address. Check the email or ask an administrator to create the account.'
      : 'The password is not correct for this email address. Check the password and try again.';
    await logAudit(c, '', 'LOGIN_FAILURE', 'auth', email, null, { ip_hash: ip, reason: code });
    return errorResponse(c, notFound ? 404 : 401, code, message);
  }

  // Bookkeeping does not need to delay the user.
  c.executionCtx.waitUntil(
    Promise.all([
      resetLoginFailures(c.env, body.email),
      logAudit(c, data.user.id, 'LOGIN_SUCCESS', 'auth', data.user.id, null, { ip_hash: ip })
    ])
  );

  const supabaseAdmin = getSupabase(c.env);
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('role, must_change_password, mfa_enabled, temp_password_expires_at, status')
    .eq('id', data.user.id)
    .single();

  if (!profile || profile.status === 'deactivated') {
    return errorResponse(c, 403, 'ACCOUNT_UNAVAILABLE', 'This account is not active. Contact an administrator.');
  }

  const base = {
    role: profile.role as 'student' | 'faculty' | 'admin',
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at,
    user: { id: data.user.id, email: data.user.email }
  };

  if (profile.role === 'faculty') {
    if (profile.must_change_password) {
      if (profile.temp_password_expires_at && new Date(profile.temp_password_expires_at) < new Date()) {
        return errorResponse(
          c,
          403,
          'TEMP_PASSWORD_EXPIRED',
          'Your temporary password has expired. Ask an administrator for a new one.'
        );
      }
      return c.json({ ...base, onboardingRequired: 'password' });
    }
    if (!profile.mfa_enabled) {
      return c.json({ ...base, onboardingRequired: 'mfa' });
    }
    const mfaTicket = await signSessionToken(c.env, {
      sub: data.user.id,
      kind: 'ticket',
      ttlSeconds: 5 * 60
    });
    return c.json({ ...base, mfaRequired: true, mfaTicket });
  }

  const mfaToken = await signSessionToken(c.env, {
    sub: data.user.id,
    kind: 'mfa',
    ttlSeconds: 12 * 60 * 60
  });
  return c.json({ ...base, mfaToken });
});

// Second factor for an existing faculty login. The ticket proves the password
// step only; a valid authenticator or recovery code is always required.
auth.post('/mfa/challenge', authRateLimiter, zValidator('json', MfaChallengeSchema), async (c) => {
  const body = c.req.valid('json');
  const payload = await verifySessionToken(c.env, body.ticket, 'ticket');
  if (!payload) {
    return errorResponse(c, 401, 'TICKET_INVALID', 'Your sign-in session expired. Sign in again.');
  }
  const ip = c.req.header('CF-Connecting-IP') || 'unknown';
  const mfaLock = await checkLoginLock(c.env, `mfa:${payload.sub}`, ip);
  if (mfaLock.locked) {
    return errorResponse(c, 429, 'ACCOUNT_LOCKED', 'Too many wrong codes. Try again in 5 minutes.');
  }

  const supabase = getSupabase(c.env);
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, status, mfa_enabled, mfa_secret, mfa_recovery_codes')
    .eq('id', payload.sub)
    .single();

  if (!profile || profile.status !== 'active' || profile.role !== 'faculty' || !profile.mfa_enabled || !profile.mfa_secret) {
    return errorResponse(c, 403, 'MFA_NOT_READY', 'Two-factor authentication is not set up for this account.');
  }

  const code = body.code.trim();
  const isTotp = /^\d{6}$/.test(code);
  let verified = false;

  if (isTotp) {
    verified = await verifyTotpCode(profile.mfa_secret, code);
  }

  if (!verified) {
    const hashed = await sha256Hex(normalizeRecoveryCode(code));
    const codes: string[] = Array.isArray(profile.mfa_recovery_codes) ? profile.mfa_recovery_codes : [];
    if (codes.includes(hashed)) {
      verified = true;
      await supabase
        .from('profiles')
        .update({ mfa_recovery_codes: codes.filter((x) => x !== hashed), updated_at: new Date().toISOString() })
        .eq('id', profile.id);
      await logAudit(c, profile.id, 'MFA_RECOVERY_CODE_USED', 'profiles', profile.id, null, {
        remaining: codes.length - 1
      });
    }
  }

  if (!verified) {
    await registerLoginFailure(c.env, `mfa:${profile.id}`, ip);
    return errorResponse(c, 401, 'MFA_CODE_INVALID', 'That code is not correct. Try the next code or a recovery code.');
  }

  const mfaToken = await signSessionToken(c.env, {
    sub: profile.id,
    kind: 'mfa',
    ttlSeconds: 12 * 60 * 60
  });

  return c.json({ success: true, mfaToken });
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
  if (!(await verifyCaptcha(c.env, body.captchaId, body.captchaAnswer))) {
    return errorResponse(c, 400, 'CAPTCHA_FAILED', 'The characters did not match. Try again with the new image.');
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
  await logAudit(c, user.id, 'PASSWORD_CHANGE', 'auth', user.id, null, null, c.req.header('CF-Connecting-IP') || '');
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
  if (!(await verifyCaptcha(c.env, body.captchaId, body.captchaAnswer))) {
    return errorResponse(c, 400, 'CAPTCHA_FAILED', 'The characters did not match. Try again with the new image.');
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

  const createLogin = () =>
    supabase.auth.admin.createUser({
      email: body.email,
      password: body.password,
      email_confirm: true
    });
  let { data: userData, error: userErr } = await createLogin();
  if (userErr && /already|registered|exists/i.test(userErr.message || '')) {
    // A deleted profile can leave its login behind. Clear it, then try once more.
    if (await cleanupOrphanLogin(c.env, body.email)) {
      const retry = await createLogin();
      userData = retry.data;
      userErr = retry.error;
    }
  }

  if (userErr || !userData?.user) {
    const msg = /already|registered|exists/i.test(userErr?.message || '')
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

  await logAudit(c, userData.user.id, 'SELF_REGISTRATION', 'profiles', userData.user.id, null, {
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
  let counsellorDesignation: string | null = null;
  let counsellorDept: string | null = null;
  if (profile.role === 'student') {
    const counsellor = await getCounsellor(c.env, profile);
    if (counsellor) {
      counsellorName = counsellor.name;
      counsellorCallSign = counsellor.display_name || counsellor.name;
      counsellorDesignation = counsellor.designation || null;
      counsellorDept = counsellor.dept || null;
    }
  }

  const { mfa_secret, mfa_recovery_codes, temp_password_digest, temp_password_cipher, ...safeProfile } =
    profile as typeof profile & {
      mfa_secret?: unknown;
      mfa_recovery_codes?: unknown;
      temp_password_digest?: unknown;
      temp_password_cipher?: unknown;
    };

  const permissions = await getEffectivePermissions(c.env, profile);

  return c.json({
    profile: {
      ...safeProfile,
      permissions,
      email: profile.email || user.email,
      counsellor_name: counsellorName,
      counsellor_call_sign: counsellorCallSign,
      counsellor_designation: counsellorDesignation,
      counsellor_dept: counsellorDept
    },
    requestId: requestId(c)
  });
});

export default auth;
