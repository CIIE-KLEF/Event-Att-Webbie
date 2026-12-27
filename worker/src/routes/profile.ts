import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { ProfileUpdateSchema, PaginationQuerySchema, DesignationInputSchema } from '@cii/shared';
import { canonicalDesignation } from '../services/designations';
import { createAuthClient, getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import type { Env } from '../config';
import { getCounsellor, listFaculty } from '../services/approvals';
import { getEffectivePermissions } from '../services/permissions';

const profileRoutes = new Hono<{ Bindings: Env }>();

// Own profile with contact details and the assigned counsellor.
profileRoutes.get('/', requireAuth, async (c) => {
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

  return c.json({
    profile: {
      ...safeProfile,
      permissions: await getEffectivePermissions(c.env, profile),
      email: profile.email || user.email,
      counsellor_name: counsellorName,
      counsellor_call_sign: counsellorCallSign,
      counsellor_designation: counsellorDesignation,
      counsellor_dept: counsellorDept
    }
  });
});

// Update own details. Faculty can set the call sign students see.
profileRoutes.patch('/', requireAuth, zValidator('json', ProfileUpdateSchema), async (c) => {
  const profile = c.get('profile');
  const user = c.get('authUser');
  const body = c.req.valid('json');
  const supabase = getSupabase(c.env);

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.name !== undefined) updates.name = body.name;
  if (body.dept !== undefined) updates.dept = body.dept;
  if (body.phone !== undefined) updates.phone = body.phone;
  if (body.year !== undefined) updates.year = body.year;
  if (body.studentId !== undefined) updates.student_id = body.studentId;
  if (body.empId !== undefined) updates.emp_id = body.empId;
  if (body.avatarUrl !== undefined) updates.avatar_url = body.avatarUrl || null;

  if (body.displayName !== undefined) {
    if (profile.role === 'student') {
      return errorResponse(c, 403, 'FORBIDDEN', 'Only faculty can change a call sign.');
    }
    updates.display_name = body.displayName || null;
  }

  const { data, error } = await supabase
    .from('profiles')
    .update(updates)
    .eq('id', user.id)
    .select()
    .single();

  if (error) {
    return errorResponse(c, 500, 'UPDATE_FAILED', 'Could not save your profile.');
  }

  await logAudit(
    c.env,
    user.id,
    'UPDATE_OWN_PROFILE',
    'profiles',
    user.id,
    profile,
    data,
    c.req.header('CF-Connecting-IP') || ''
  );

  return c.json({ success: true, profile: { ...data, email: data.email || user.email } });
});

// A faculty member may replace their own authenticator after login. The
// current password is checked again, and MFA must be enrolled again at once.
profileRoutes.post(
  '/mfa/reset',
  requireAuth,
  requireRole('faculty'),
  zValidator('json', z.object({ password: z.string().min(1, 'Enter your password') })),
  async (c) => {
    const profile = c.get('profile');
    const user = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    const authClient = createAuthClient(c.env);
    const { error: verifyErr } = await authClient.auth.signInWithPassword({
      email: user.email,
      password: body.password
    });
    if (verifyErr) {
      return errorResponse(c, 400, 'CURRENT_PASSWORD_INVALID', 'Your password is not correct.');
    }

    const { error } = await supabase
      .from('profiles')
      .update({
        mfa_enabled: false,
        mfa_secret: null,
        mfa_enrolled_at: null,
        mfa_recovery_codes: [],
        onboarding_completed_at: null,
        updated_at: new Date().toISOString()
      })
      .eq('id', user.id);

    if (error) {
      return errorResponse(c, 500, 'MFA_RESET_FAILED', 'Could not reset two-factor authentication.');
    }

    await logAudit(c.env, user.id, 'SELF_MFA_RESET', 'profiles', user.id, {
      mfa_enabled: profile.mfa_enabled
    }, { mfa_enabled: false });

    return c.json({ success: true, message: 'Add a new authenticator now.' });
  }
);

// Own activity log, including failures from imports this user ran.
profileRoutes.get(
  '/logs',
  requireAuth,
  zValidator('query', z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().optional() })),
  async (c) => {
    const user = c.get('authUser');
    const { limit, cursor } = c.req.valid('query');
    const supabase = getSupabase(c.env);
    let query = supabase
      .from('audit_logs')
      .select('id, actor_id, action, entity, entity_id, before, after, created_at')
      .eq('actor_id', user.id)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (cursor) query = query.lt('created_at', cursor);
    const { data, error } = await query;
    if (error) {
      return errorResponse(c, 500, 'DB_ERROR', 'Could not fetch logs.');
    }
    const nextCursor = data && data.length === limit ? data[data.length - 1].created_at : null;
    return c.json({ data: data || [], nextCursor, hasMore: !!nextCursor });
  }
);

// Active approvers for event permission requests, with the names students see.
profileRoutes.get('/approvers', requireAuth, async (c) => {
  const { getResolvedSteps } = await import('../services/approvals');
  const faculty = await listFaculty(c.env);
  const event = await getResolvedSteps(c.env, 'event', faculty);
  return c.json({ event });
});

// Admin helper: list counsellors so admins can assign students.
profileRoutes.get(
  '/counsellors',
  requireAuth,
  zValidator('query', PaginationQuerySchema),
  async (c) => {
    const profile = c.get('profile');
    if (profile.role !== 'admin') {
      return errorResponse(c, 403, 'FORBIDDEN', 'Admin access required.');
    }
    const faculty = await listFaculty(c.env);
    const counsellors = faculty.filter((f) => f.is_counsellor);
    return c.json({ data: counsellors });
  }
);

// Designations in use or predefined, for suggestions in forms.
profileRoutes.get('/designations', requireAuth, async (c) => {
  const { data, error } = await getSupabase(c.env).from('designations').select('label').order('label');
  if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not load designations.');
  return c.json({ data: (data || []).map((d) => d.label) });
});

// Faculty change their own designation. Admin can change any account in People.
profileRoutes.patch(
  '/designation',
  requireAuth,
  requireRole('faculty'),
  zValidator('json', z.object({ designation: DesignationInputSchema })),
  async (c) => {
    const user = c.get('authUser');
    const { designation } = c.req.valid('json');
    const label = await canonicalDesignation(c.env, designation);
    const { error } = await getSupabase(c.env).from('profiles').update({ designation: label, updated_at: new Date().toISOString() }).eq('id', user.id);
    if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not save the designation.');
    await logAudit(c.env, user.id, 'UPDATE_DESIGNATION', 'profiles', user.id, null, { designation: label }, c.req.header('CF-Connecting-IP') || '');
    return c.json({ designation: label });
  }
);

export default profileRoutes;
