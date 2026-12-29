import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { ProfileUpdateSchema, PaginationQuerySchema, DesignationInputSchema } from '@cii/shared';
import { queryAuditLogs } from '../services/auditQuery';
import { canonicalDesignation } from '../services/designations';
import { createAuthClient, getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import type { Env } from '../config';
import { getCounsellor, listFaculty } from '../services/approvals';
import { getEffectivePermissions, hasPermission } from '../services/permissions';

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
    c,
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

    await logAudit(c, user.id, 'SELF_MFA_RESET', 'profiles', user.id, {
      mfa_enabled: profile.mfa_enabled
    }, { mfa_enabled: false });

    return c.json({ success: true, message: 'Add a new authenticator now.' });
  }
);

// Own activity log, including failures from imports this user ran.
const MyLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  q: z.string().max(120).optional(),
  action: z.string().max(80).optional(),
  module: z.string().max(80).optional(),
  status: z.enum(['success', 'failed', 'needs_attention']).optional(),
  severity: z.enum(['info', 'warning', 'error']).optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  sort: z.enum(['newest', 'oldest']).default('newest'),
  attention: z.enum(['true', 'false']).optional()
});

profileRoutes.get('/logs', requireAuth, zValidator('query', MyLogsQuerySchema), async (c) => {
  const user = c.get('authUser');
  try {
    const result = await queryAuditLogs(c.env, c.req.valid('query'), user.id);
    return c.json(result);
  } catch (error) {
    console.error('[my-logs] query failed', error);
    return errorResponse(c, 500, 'DB_ERROR', 'Could not fetch logs.');
  }
});

// Complete detail for one of the signed-in user's own entries.
profileRoutes.get('/logs/:id', requireAuth, async (c) => {
  const user = c.get('authUser');
  const id = c.req.param('id');
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return errorResponse(c, 400, 'INVALID_ID', 'Invalid log id.');
  }
  const supabase = getSupabase(c.env);
  const { data: log, error } = await supabase
    .from('audit_logs')
    .select('*, profiles:actor_id(id, name, role, email)')
    .eq('id', id)
    .eq('actor_id', user.id)
    .single();
  if (error || !log) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Log entry not found.');
  }
  const join = (log as { profiles?: { name?: string; role?: string; email?: string } | null }).profiles;
  const { profiles: _profiles, ...rest } = log as Record<string, unknown>;
  let related: Array<Record<string, unknown>> = [];
  if (rest.request_id) {
    const { data: siblings } = await supabase
      .from('audit_logs')
      .select('id, action, entity, entity_id, status, severity, error_message, created_at')
      .eq('request_id', rest.request_id as string)
      .eq('actor_id', user.id)
      .order('created_at', { ascending: true })
      .limit(50);
    related = siblings ?? [];
  }
  return c.json({
    data: {
      ...rest,
      actor_name: (rest.actor_name as string | null) || join?.name || null,
      actor_role: join?.role || (rest.actor_role as string | null) || null,
      actor_email: join?.email || null,
      actor_permissions: await getEffectivePermissions(c.env, c.get('profile'))
    },
    related
  });
});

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
    if (profile.role !== 'admin' && !(await hasPermission(c.env, profile, 'admin.access.manage'))) {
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
    await logAudit(c, user.id, 'UPDATE_DESIGNATION', 'profiles', user.id, null, { designation: label }, c.req.header('CF-Connecting-IP') || '');
    return c.json({ designation: label });
  }
);

export default profileRoutes;
