import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { ProfileUpdateSchema, PaginationQuerySchema } from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { requireAuth } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import type { Env } from '../config';
import { getCounsellor, listFaculty } from '../services/approvals';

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

  const { mfa_secret, mfa_recovery_codes, temp_password_digest, ...safeProfile } = profile as typeof profile & {
    mfa_secret?: unknown;
    mfa_recovery_codes?: unknown;
    temp_password_digest?: unknown;
  };

  return c.json({
    profile: {
      ...safeProfile,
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

// Active approvers for both request types, with the names students see.
profileRoutes.get('/approvers', requireAuth, async (c) => {
  const { getResolvedSteps } = await import('../services/approvals');
  const faculty = await listFaculty(c.env);
  const [event, medical] = await Promise.all([
    getResolvedSteps(c.env, 'event', faculty),
    getResolvedSteps(c.env, 'medical', faculty)
  ]);
  return c.json({ event, medical });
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

export default profileRoutes;
