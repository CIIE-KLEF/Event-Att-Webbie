import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { MfaCodeSchema, OnboardingPasswordSchema } from '@cii/shared';
import { createAuthClient, getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  normalizeRecoveryCode,
  otpauthUrl,
  sha256Hex,
  verifyTotpCode
} from '../services/mfa';
import type { Env } from '../config';

const onboarding = new Hono<{ Bindings: Env }>();

const limiter = rateLimit({ max: 20, windowSeconds: 60 });

// Current onboarding state for the signed-in user.
onboarding.get('/status', requireAuth, async (c) => {
  const profile = c.get('profile');
  return c.json({
    role: profile.role,
    mustChangePassword: !!profile.must_change_password,
    mfaEnabled: !!profile.mfa_enabled,
    onboarded: profile.role !== 'faculty' || (!profile.must_change_password && !!profile.mfa_enabled)
  });
});

// Step 1: replace the temporary password with a permanent one.
// The current password is checked again so a stolen session cannot change it.
onboarding.post(
  '/password',
  requireAuth,
  limiter,
  zValidator('json', OnboardingPasswordSchema),
  async (c) => {
    const profile = c.get('profile');
    const user = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    if (profile.role !== 'faculty') {
      return errorResponse(c, 400, 'NOT_REQUIRED', 'Password onboarding is for faculty accounts.');
    }

    const authClient = createAuthClient(c.env);
    const { error: verifyErr } = await authClient.auth.signInWithPassword({
      email: user.email,
      password: body.currentPassword
    });
    if (verifyErr) {
      return errorResponse(c, 400, 'CURRENT_PASSWORD_INVALID', 'Your current password is not correct.');
    }

    if (body.password === body.currentPassword) {
      return errorResponse(c, 400, 'SAME_PASSWORD', 'Choose a password that is different from the temporary one.');
    }

    const { error: updateErr } = await supabase.auth.admin.updateUserById(user.id, {
      password: body.password
    });
    if (updateErr) {
      return errorResponse(c, 400, 'PASSWORD_UPDATE_FAILED', updateErr.message || 'Could not update the password.');
    }

    await supabase
      .from('profiles')
      .update({
        must_change_password: false,
        temp_password_digest: null,
        temp_password_expires_at: null,
        password_changed_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', user.id);

    await logAudit(c.env, user.id, 'FACULTY_PASSWORD_ONBOARDING', 'profiles', user.id, null, null);

    return c.json({ success: true });
  }
);

// Step 2: generate a TOTP secret and show the setup key.
onboarding.post('/mfa/setup', requireAuth, limiter, async (c) => {
  const profile = c.get('profile');
  const user = c.get('authUser');
  const supabase = getSupabase(c.env);

  if (profile.role !== 'faculty') {
    return errorResponse(c, 400, 'NOT_REQUIRED', 'MFA onboarding is for faculty accounts.');
  }
  if (profile.must_change_password) {
    return errorResponse(c, 403, 'PASSWORD_REQUIRED', 'Create a permanent password first.');
  }
  if (profile.mfa_enabled) {
    return errorResponse(c, 409, 'MFA_ALREADY_ENABLED', 'Two-factor authentication is already on.');
  }

  const secret = generateTotpSecret();
  const { error } = await supabase
    .from('profiles')
    .update({ mfa_secret: secret, mfa_enabled: false, updated_at: new Date().toISOString() })
    .eq('id', user.id);
  if (error) {
    return errorResponse(c, 500, 'MFA_SETUP_FAILED', 'Could not start MFA setup.');
  }

  return c.json({
    secret,
    otpauthUrl: otpauthUrl(secret, user.email),
    issuer: 'CIIE Portal'
  });
});

// Step 3: verify a real code on the server. Only then is MFA marked enabled.
onboarding.post(
  '/mfa/verify',
  requireAuth,
  limiter,
  zValidator('json', MfaCodeSchema),
  async (c) => {
    const profile = c.get('profile');
    const user = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    if (profile.role !== 'faculty') {
      return errorResponse(c, 400, 'NOT_REQUIRED', 'MFA onboarding is for faculty accounts.');
    }
    if (!profile.mfa_secret) {
      return errorResponse(c, 400, 'MFA_NOT_STARTED', 'Start MFA setup first.');
    }

    const valid = await verifyTotpCode(profile.mfa_secret, body.code);
    if (!valid) {
      return errorResponse(c, 400, 'MFA_CODE_INVALID', 'That code is not correct. Check your authenticator app and try again.');
    }

    const recoveryCodes = generateRecoveryCodes();
    const hashed = await Promise.all(recoveryCodes.map((code) => sha256Hex(normalizeRecoveryCode(code))));

    const { error } = await supabase
      .from('profiles')
      .update({
        mfa_enabled: true,
        mfa_enrolled_at: new Date().toISOString(),
        mfa_recovery_codes: hashed,
        onboarding_completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', user.id);
    if (error) {
      return errorResponse(c, 500, 'MFA_VERIFY_FAILED', 'Could not save the MFA state.');
    }

    await logAudit(c.env, user.id, 'FACULTY_MFA_ENROLLED', 'profiles', user.id, null, {
      codes: hashed.length
    });

    return c.json({
      success: true,
      recoveryCodes,
      message: 'MFA is on. Sign in again to open your dashboard.'
    });
  }
);

export default onboarding;
