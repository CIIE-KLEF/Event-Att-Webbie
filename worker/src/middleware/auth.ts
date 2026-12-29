import type { Context, MiddlewareHandler, Next } from 'hono';
import { getSupabase, verifySupabaseJwt } from '../services/db';
import { logAudit } from '../services/audit';
import { errorResponse } from '../utils/response';
import { verifySessionToken } from '../services/mfa';
import type { Env } from '../config';

export interface AuthUser {
  id: string;
  email: string;
  role: string;
}

declare module 'hono' {
  interface ContextVariableMap {
    authUser: AuthUser;
    profile: import('@cii/shared').Profile;
    requestId: string;
    startedAt: number;
  }
}

// Failed-login counters live in KV, shared by every Worker instance. An
// in-memory Map resets per isolate, so attackers could bypass it.
// shortcut: KV is eventually consistent, so a burst can slip a few tries past. Upgrade to a Durable Object for strict counting.
const LOCK_WINDOW_SECONDS = 5 * 60;
const MAX_FAILS_PER_EMAIL = 10;
const MAX_FAILS_PER_IP = 30;

const emailKey = (email: string) => `lf:email:${email.trim().toLowerCase()}`;
const ipKey = (ip: string) => `lf:ip:${ip}`;

async function readCount(env: Env, key: string): Promise<number> {
  return parseInt((await env.RATE_LIMITS.get(key)) || '0', 10) || 0;
}

export async function checkLoginLock(env: Env, email: string, ip: string): Promise<{ locked: boolean }> {
  const [byEmail, byIp] = await Promise.all([readCount(env, emailKey(email)), readCount(env, ipKey(ip))]);
  const locked = byEmail >= MAX_FAILS_PER_EMAIL || byIp >= MAX_FAILS_PER_IP;
  return { locked };
}

export async function registerLoginFailure(env: Env, email: string, ip: string): Promise<void> {
  for (const key of [emailKey(email), ipKey(ip)]) {
    const next = (await readCount(env, key)) + 1;
    await env.RATE_LIMITS.put(key, String(next), { expirationTtl: LOCK_WINDOW_SECONDS });
  }
}

export async function resetLoginFailures(env: Env, email: string): Promise<void> {
  await env.RATE_LIMITS.delete(emailKey(email));
}

// Hono middleware. Reads the Worker env from the request context.
export const requireAuth: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const env = c.env;
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return errorResponse(c, 401, 'UNAUTHORIZED', 'Authentication token is required.');
  }
  const token = authHeader.slice(7);
  const { valid, user } = await verifySupabaseJwt(token, env);
  if (!valid || !user) {
    return errorResponse(c, 401, 'UNAUTHORIZED', 'Invalid or expired authentication token.');
  }

  // Load profile for role + status gate
  const supabase = getSupabase(env);
  const { data: profile, error: profileErr } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.sub)
    .single();

  if (profileErr || !profile) {
    console.error('[auth] profile lookup failed', profileErr?.code, profileErr?.message, user.sub);
    return errorResponse(c, 403, 'NO_PROFILE', 'No active profile found for this account.');
  }

  if (profile.status === 'deactivated') {
    return errorResponse(c, 403, 'ACCOUNT_DEACTIVATED', 'This account has been deactivated. Contact an administrator.');
  }

  c.set('authUser', { id: user.sub, email: user.email, role: profile.role });
  c.set('profile', profile);
  c.set('requestId', crypto.randomUUID());
  c.set('startedAt', Date.now());

  await next();
};

// Faculty must finish onboarding and pass MFA on every login before any
// application route is reachable. Admin and student accounts pass through.
export const requireOnboarding: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const profile = c.get('profile');
  if (!profile || profile.role !== 'faculty') {
    return next();
  }
  if (profile.must_change_password) {
    return errorResponse(c, 403, 'ONBOARDING_PASSWORD_REQUIRED', 'Create a permanent password before you continue.');
  }
  if (!profile.mfa_enabled) {
    return errorResponse(c, 403, 'ONBOARDING_MFA_REQUIRED', 'Set up two-factor authentication before you continue.');
  }
  const payload = await verifySessionToken(c.env, c.req.header('X-MFA-Token'), 'mfa');
  if (!payload || payload.sub !== profile.id) {
    return errorResponse(c, 401, 'MFA_REQUIRED', 'Verify your authenticator code to continue.');
  }
  return next();
};

export function requireRole(...roles: string[]) {
  return async (c: Context, next: Next) => {
    const profile = c.get('profile');
    if (!profile) {
      return errorResponse(c, 401, 'UNAUTHORIZED', 'Authentication required.');
    }
    if (roles.length > 0 && !roles.includes(profile.role)) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to access this resource.');
    }
    await next();
  };
}
