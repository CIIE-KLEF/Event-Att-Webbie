import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import {
  CreateFacultySchema,
  CreateStudentSchema,
  UpdateProfileStatusSchema,
  BulkUpdateStudentsSchema,
  BulkDeleteStudentsSchema,
  PaginationQuerySchema,
  ApprovalStepSchema,
  UpdateApprovalStepSchema,
  SYSTEM_ADMIN_ID,
  PERMISSION_KEYS,
  secondaryAdminEditBlock,
  type PermissionKey
} from '@cii/shared';
import { hasPermission, getGrantedPermissions } from '../services/permissions';
import { queryAuditLogs } from '../services/auditQuery';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse, mapSupabaseError } from '../utils/response';
import { listFaculty } from '../services/approvals';
import { encryptSecret, decryptSecret } from '../services/secrets';
import { removePerson, cleanupOrphanLogin } from '../services/removal';
import { studentRows, approvalRows } from '../services/reports';
import { canonicalDesignation } from '../services/designations';
import { sha256Hex } from '../services/mfa';
import type { Env } from '../config';

const admin = new Hono<{ Bindings: Env }>();

// Admins hold every permission. A faculty member can get these keys as a
// "second administrator" from the Permissions page.
async function canOne(c: Context<{ Bindings: Env }>, keys: PermissionKey[]): Promise<boolean> {
  const profile = c.get('profile');
  if (!profile) return false;
  if (profile.role === 'admin') return true;
  for (const key of keys) {
    if (await hasPermission(c.env, profile, key)) return true;
  }
  return false;
}

// Strong, unique temporary password for a new faculty account.
function generateTemporaryPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  const raw = Array.from(bytes, (b) => b.toString(36)).join('').slice(0, 8);
  return `Ciie#${raw}${Math.floor(Math.random() * 90 + 10)}aA`;
}

admin.get(
  '/users',
  requireAuth,
  zValidator('query', PaginationQuerySchema),
  async (c) => {
    if (!(await canOne(c, ['admin.access.manage', 'admin.accounts.reset']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view accounts.');
    }
    const { limit, cursor, status, search } = c.req.valid('query');
    const supabase = getSupabase(c.env);

    // The built-in system administrator is never part of people lists.
    let query = supabase
      .from('profiles')
      .select('*')
      .neq('id', SYSTEM_ADMIN_ID)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (status) {
      query = query.eq('status', status);
    }
    if (search) {
      const term = search.replace(/[%,()]/g, '');
      query = query.or(
        `name.ilike.%${term}%,dept.ilike.%${term}%,email.ilike.%${term}%,student_id.ilike.%${term}%,team_name.ilike.%${term}%`
      );
    }
    if (cursor) {
      query = query.lt('created_at', cursor);
    }

    const { data, error } = await query;
    if (error) {
      return errorResponse(c, 500, 'DB_ERROR', 'Could not fetch users.');
    }

    const nextCursor = data && data.length === limit ? data[data.length - 1].created_at : null;

    return c.json({
      data: (data || []).map(
        ({ mfa_secret, mfa_recovery_codes, temp_password_digest, temp_password_cipher, ...rest }) => rest
      ),
      nextCursor,
      hasMore: !!nextCursor
    });
  }
);

// Every student for the People page, grouped by year on the client.
// Counts are always by number of students.
admin.get('/students', requireAuth, async (c) => {
  if (!(await canOne(c, ['admin.access.manage', 'admin.accounts.reset']))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view students.');
  }
  const supabase = getSupabase(c.env);
  const { data, error } = await supabase
    .from('profiles')
    .select('id, role, status, name, dept, email, avatar_url, display_name, emp_id, student_id, year, program_type, phone, team_name, counsellor_id, is_counsellor, designation, must_change_password, mfa_enabled, created_at, updated_at')
    .eq('role', 'student')
    .neq('id', SYSTEM_ADMIN_ID)
    .order('name', { ascending: true })
    .limit(2000);
  if (error) {
    return errorResponse(c, 500, 'DB_ERROR', 'Could not fetch students.');
  }
  const students = data || [];
  const counts: Record<string, number> = { all: students.length, Y23: 0, Y24: 0, Y25: 0, other: 0 };
  for (const s of students) {
    const text = String(s.year || '').trim().toUpperCase();
    const key = text === 'Y23' || text === 'Y24' || text === 'Y25' ? text : 'other';
    counts[key] += 1;
  }
  return c.json({ data: students, counts });
});

// Admin Create Faculty Account
admin.post(
  '/faculty',
  requireAuth,
  rateLimit({ max: 10, windowSeconds: 60 }),
  zValidator('json', CreateFacultySchema),
  async (c) => {
    if (!(await canOne(c, ['admin.access.manage']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to create accounts.');
    }
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);
    const email = body.email.trim().toLowerCase();

    // Clear duplicate message before any login is created.
    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('id, role, email')
      .eq('email', email)
      .maybeSingle();
    if (existingProfile) {
      const detail = `An account with this email already exists (${existingProfile.role}). Use another email or edit the existing account.`;
      await logAudit(c, adminUser.id, 'CREATE_FACULTY_FAILED', 'profiles', email, null, { error: detail, role: existingProfile.role }, '', {
        status: 'failed',
        error: detail,
        targetLabel: email,
        permissionResult: 'Allowed: admin.access.manage',
        dbResult: 'Not started: duplicate email'
      });
      return errorResponse(c, 409, 'EMAIL_EXISTS', detail);
    }

    // Save the designation first. Any custom text is accepted by the database.
    let designation: string;
    try {
      designation = await canonicalDesignation(c.env, body.designation);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Could not save the designation.';
      await logAudit(c, adminUser.id, 'CREATE_FACULTY_FAILED', 'designations', email, null, { error: detail, designation: body.designation }, '', {
        status: 'failed',
        error: detail,
        targetLabel: email
      });
      return errorResponse(c, 400, 'DESIGNATION_FAILED', `Could not save the designation: ${detail}`);
    }

    const finalPassword = body.initialPassword || generateTemporaryPassword();
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    const createLogin = () =>
      supabase.auth.admin.createUser({
        email,
        password: finalPassword,
        email_confirm: true,
        user_metadata: { role: 'faculty', name: body.name }
      });
    let { data: userData, error: userErr } = await createLogin();
    if (userErr && /already|registered|exists/i.test(userErr.message || '')) {
      // A deleted profile can leave its login behind. Clear it, then try once more.
      if (await cleanupOrphanLogin(c.env, email)) {
        const retry = await createLogin();
        userData = retry.data;
        userErr = retry.error;
      }
    }

    if (userErr || !userData?.user) {
      const raw = userErr?.message || 'Unknown error';
      const duplicate = /already|registered|exists/i.test(raw);
      const detail = duplicate
        ? 'This email already has a login for another account. Use another email or edit the existing account.'
        : `Could not create the login: ${raw}`;
      await logAudit(c, adminUser.id, 'CREATE_FACULTY_FAILED', 'auth', email, null, { error: raw }, '', {
        status: 'failed',
        error: raw,
        targetLabel: email,
        dbResult: 'Login creation failed'
      });
      return errorResponse(c, duplicate ? 409 : 400, duplicate ? 'EMAIL_EXISTS' : 'USER_CREATION_FAILED', detail);
    }

    const { error: profileErr } = await supabase.from('profiles').insert({
      id: userData.user.id,
      role: 'faculty',
      designation,
      is_counsellor: body.isCounsellor ?? false,
      must_change_password: true,
      temp_password_expires_at: expiresAt,
      temp_password_cipher: await encryptSecret(c.env, finalPassword),
      temp_password_digest: await sha256Hex(`temp:${finalPassword}`),
      status: 'active',
      name: body.name,
      dept: body.dept,
      emp_id: body.empId || null,
      phone: body.phone || null,
      display_name: body.displayName || null,
      email
    });

    if (profileErr) {
      // Roll back the login so no partial or orphaned account stays behind.
      const { error: rollbackErr } = await supabase.auth.admin.deleteUser(userData.user.id);
      const raw = profileErr.message || 'Unknown database error';
      const detail = `Could not create the faculty profile: ${raw}${rollbackErr ? '. The partial login could not be removed.' : ' The new login was removed.'}`;
      await logAudit(c, adminUser.id, 'CREATE_FACULTY_FAILED', 'profiles', email, null, {
        error: raw,
        rollback: rollbackErr ? rollbackErr.message : 'login deleted'
      }, '', {
        status: 'failed',
        error: raw,
        targetLabel: email,
        permissionResult: 'Allowed: admin.access.manage',
        dbResult: rollbackErr ? `Profile insert failed; rollback failed: ${rollbackErr.message}` : 'Profile insert failed; login rolled back'
      });
      return errorResponse(c, 500, 'PROFILE_CREATION_FAILED', detail);
    }

    await logAudit(
      c,
      adminUser.id,
      'CREATE_FACULTY',
      'profiles',
      userData.user.id,
      null,
      { role: 'faculty', designation, name: body.name, dept: body.dept, email },
      c.req.header('CF-Connecting-IP') || '',
      {
        targetLabel: body.name,
        permissionResult: 'Allowed: admin.access.manage',
        dbResult: 'Login and profile created',
        timeline: [
          { step: 'Checked duplicate email', ok: true },
          { step: 'Saved designation', detail: designation, ok: true },
          { step: 'Created login', ok: true },
          { step: 'Created faculty profile', ok: true }
        ]
      }
    );

    return c.json(
      {
        success: true,
        email,
        message: `Faculty account created for ${email}`,
        temporaryPassword: finalPassword,
        temporaryPasswordExpiresAt: expiresAt
      },
      201
    );
  }
);

// Admin Create Student Account
admin.post(
  '/students',
  requireAuth,
  rateLimit({ max: 10, windowSeconds: 60 }),
  zValidator('json', CreateStudentSchema),
  async (c) => {
    if (!(await canOne(c, ['admin.access.manage']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to create accounts.');
    }
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);
    const email = body.email.trim().toLowerCase();
    const studentId = body.studentId.trim();

    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('id, role, email')
      .eq('email', email)
      .maybeSingle();
    if (existingProfile) {
      const detail = `An account with this email already exists (${existingProfile.role}). Use another email or edit the existing account.`;
      await logAudit(c, adminUser.id, 'CREATE_STUDENT_FAILED', 'profiles', email, null, { error: detail, role: existingProfile.role }, '', {
        status: 'failed',
        error: detail,
        targetLabel: email,
        permissionResult: 'Allowed: admin.access.manage',
        dbResult: 'Not started: duplicate email'
      });
      return errorResponse(c, 409, 'EMAIL_EXISTS', detail);
    }

    const { data: existingId } = await supabase
      .from('profiles')
      .select('id, email')
      .eq('student_id', studentId)
      .maybeSingle();
    if (existingId) {
      const detail = `Student ID ${studentId} already belongs to ${existingId.email || 'another account'}.`;
      await logAudit(c, adminUser.id, 'CREATE_STUDENT_FAILED', 'profiles', email, null, { error: detail, studentId }, '', {
        status: 'failed',
        error: detail,
        targetLabel: email,
        permissionResult: 'Allowed: admin.access.manage',
        dbResult: 'Not started: duplicate student ID'
      });
      return errorResponse(c, 409, 'STUDENT_ID_EXISTS', detail);
    }

    if (body.counsellorId) {
      const { data: counsellor } = await supabase
        .from('profiles')
        .select('id, role')
        .eq('id', body.counsellorId)
        .maybeSingle();
      if (!counsellor || counsellor.role !== 'faculty') {
        return errorResponse(c, 400, 'INVALID_COUNSELLOR', 'The selected counsellor is not a faculty account.');
      }
    }

    const finalPassword = body.initialPassword || generateTemporaryPassword();

    const createLogin = () =>
      supabase.auth.admin.createUser({
        email,
        password: finalPassword,
        email_confirm: true,
        user_metadata: { role: 'student', name: body.name }
      });
    let { data: userData, error: userErr } = await createLogin();
    if (userErr && /already|registered|exists/i.test(userErr.message || '')) {
      // A deleted profile can leave its login behind. Clear it, then try once more.
      if (await cleanupOrphanLogin(c.env, email)) {
        const retry = await createLogin();
        userData = retry.data;
        userErr = retry.error;
      }
    }

    if (userErr || !userData?.user) {
      const raw = userErr?.message || 'Unknown error';
      const duplicate = /already|registered|exists/i.test(raw);
      const detail = duplicate
        ? 'This email already has a login for another account. Use another email or edit the existing account.'
        : `Could not create the login: ${raw}`;
      await logAudit(c, adminUser.id, 'CREATE_STUDENT_FAILED', 'auth', email, null, { error: raw }, '', {
        status: 'failed',
        error: raw,
        targetLabel: email,
        dbResult: 'Login creation failed'
      });
      return errorResponse(c, duplicate ? 409 : 400, duplicate ? 'EMAIL_EXISTS' : 'USER_CREATION_FAILED', detail);
    }

    const { error: profileErr } = await supabase.from('profiles').insert({
      id: userData.user.id,
      role: 'student',
      status: 'active',
      name: body.name,
      dept: body.dept,
      student_id: studentId,
      year: body.year,
      program_type: body.programType || null,
      phone: body.phone || null,
      team_name: body.teamName || null,
      counsellor_id: body.counsellorId || null,
      email
    });

    if (profileErr) {
      const { error: rollbackErr } = await supabase.auth.admin.deleteUser(userData.user.id);
      const raw = profileErr.message || 'Unknown database error';
      const detail = `Could not create the student profile: ${raw}${rollbackErr ? '. The partial login could not be removed.' : ' The new login was removed.'}`;
      await logAudit(c, adminUser.id, 'CREATE_STUDENT_FAILED', 'profiles', email, null, {
        error: raw,
        rollback: rollbackErr ? rollbackErr.message : 'login deleted'
      }, '', {
        status: 'failed',
        error: raw,
        targetLabel: email,
        permissionResult: 'Allowed: admin.access.manage',
        dbResult: rollbackErr ? `Profile insert failed; rollback failed: ${rollbackErr.message}` : 'Profile insert failed; login rolled back'
      });
      return errorResponse(c, 500, 'PROFILE_CREATION_FAILED', detail);
    }

    if (body.counsellorId) {
      await supabase
        .from('profiles')
        .update({ is_counsellor: true, updated_at: new Date().toISOString() })
        .eq('id', body.counsellorId)
        .eq('role', 'faculty');
    }

    await logAudit(
      c,
      adminUser.id,
      'CREATE_STUDENT',
      'profiles',
      userData.user.id,
      null,
      { role: 'student', name: body.name, dept: body.dept, studentId, year: body.year, email },
      c.req.header('CF-Connecting-IP') || '',
      {
        targetLabel: body.name,
        permissionResult: 'Allowed: admin.access.manage',
        dbResult: 'Login and profile created',
        timeline: [
          { step: 'Checked duplicate email and student ID', ok: true },
          { step: 'Created login', ok: true },
          { step: 'Created student profile', ok: true }
        ]
      }
    );

    return c.json(
      {
        success: true,
        email,
        message: `Student account created for ${email}`,
        temporaryPassword: finalPassword
      },
      201
    );
  }
);

// Admin Update Any Profile Detail
admin.patch(
  '/users/:id',
  requireAuth,
  zValidator('json', UpdateProfileStatusSchema),
  async (c) => {
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const userId = c.req.param('id');
    const supabase = getSupabase(c.env);

    // Access changes and password resets need their own permission.
    const touchesPassword = !!body.password;
    const touchesAccess = [
      body.role,
      body.status,
      body.designation,
      body.isCounsellor,
      body.name,
      body.dept,
      body.phone,
      body.year,
      body.programType,
      body.studentId,
      body.empId,
      body.displayName,
      body.avatarUrl,
      body.teamName,
      body.counsellorId,
      body.email
    ].some((value) => value !== undefined);
    if (touchesAccess && !(await canOne(c, ['admin.access.manage']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to change account access.');
    }
    if (touchesPassword && !(await canOne(c, ['admin.accounts.reset']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to reset account passwords.');
    }
    if (!touchesAccess && !touchesPassword && !(await canOne(c, ['admin.access.manage', 'admin.accounts.reset']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to edit accounts.');
    }
    if (userId === SYSTEM_ADMIN_ID && adminUser.id !== SYSTEM_ADMIN_ID) {
      return errorResponse(c, 403, 'PROTECTED_ACCOUNT', 'The system administrator account is protected.');
    }

    const { data: existing, error: fetchErr } = await supabase.from('profiles').select('*').eq('id', userId).single();
    if (fetchErr || !existing) {
      return errorResponse(c, 404, 'USER_NOT_FOUND', 'User not found.');
    }

    // A second administrator cannot edit the primary administrator account or
    // change any role, so they cannot escalate access or change the top account.
    const editBlock = secondaryAdminEditBlock(adminUser.role, existing.role, body.role !== undefined);
    if (editBlock) {
      return errorResponse(c, 403, 'PROTECTED_ACCOUNT', editBlock);
    }

    // Administrators cannot raise or lower their own role or status.
    if (userId === adminUser.id) {
      if (body.role !== undefined && body.role !== existing.role) {
        return errorResponse(c, 400, 'SELF_CHANGE', 'You cannot change your own role.');
      }
      if (body.status !== undefined && body.status !== existing.status) {
        return errorResponse(c, 400, 'SELF_CHANGE', 'You cannot change your own account status.');
      }
    }

    // Keep at least one active administrator when another admin is changed.
    if (existing.role === 'admin' && ((body.role && body.role !== 'admin') || body.status === 'deactivated')) {
      const { count } = await supabase
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .eq('role', 'admin')
        .eq('status', 'active')
        .neq('id', userId);
      if (!count) {
        return errorResponse(c, 400, 'LAST_ADMIN', 'The portal needs at least one active administrator.');
      }
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString()
    };
    if (body.status !== undefined) updates.status = body.status;
    if (body.role !== undefined) updates.role = body.role;
    if (body.designation !== undefined) {
      updates.designation = body.designation ? await canonicalDesignation(c.env, body.designation) : null;
    }
    if (body.isCounsellor !== undefined) updates.is_counsellor = body.isCounsellor;
    if (body.name !== undefined) updates.name = body.name;
    if (body.dept !== undefined) updates.dept = body.dept;
    if (body.phone !== undefined) updates.phone = body.phone;
    if (body.year !== undefined) updates.year = body.year;
    if (body.programType !== undefined) updates.program_type = body.programType;
    if (body.studentId !== undefined) updates.student_id = body.studentId;
    if (body.empId !== undefined) updates.emp_id = body.empId;
    if (body.displayName !== undefined) updates.display_name = body.displayName || null;
    if (body.avatarUrl !== undefined) updates.avatar_url = body.avatarUrl || null;
    if (body.teamName !== undefined) updates.team_name = body.teamName;
    if (body.counsellorId !== undefined) updates.counsellor_id = body.counsellorId;
    if (body.email !== undefined && body.email !== existing.email) updates.email = body.email;

    // Contact details change on the auth account too.
    const authUpdates: { email?: string; password?: string; email_confirm?: boolean } = {};
    if (body.email !== undefined && body.email !== existing.email) {
      authUpdates.email = body.email;
      authUpdates.email_confirm = true;
    }
    if (body.password) authUpdates.password = body.password;
    if (Object.keys(authUpdates).length > 0) {
      const { error: authErr } = await supabase.auth.admin.updateUserById(userId, authUpdates);
      if (authErr) {
        return errorResponse(c, 400, 'AUTH_UPDATE_FAILED', authErr.message || 'Could not update login details.');
      }
    }

    const { data: updated, error: updateErr } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', userId)
      .select()
      .single();

    if (updateErr) {
      const err = mapSupabaseError(updateErr);
      return errorResponse(c, err.status, err.code, err.message);
    }

    // Assigning a student to a faculty member marks that person as a counsellor.
    if (body.counsellorId) {
      await supabase
        .from('profiles')
        .update({ is_counsellor: true, updated_at: new Date().toISOString() })
        .eq('id', body.counsellorId)
        .eq('role', 'faculty');
    }

    await logAudit(
      c,
      adminUser.id,
      'UPDATE_PROFILE',
      'profiles',
      userId,
      existing,
      updated,
      c.req.header('CF-Connecting-IP') || '',
      {
        targetLabel: existing.name || existing.email || userId,
        permissionResult: adminUser.role === 'admin' ? 'Allowed: administrator' : 'Allowed: second administrator permission',
        dbResult: 'Profile updated'
      }
    );

    const { mfa_secret, mfa_recovery_codes, temp_password_digest, temp_password_cipher, ...safeUser } =
      updated as typeof updated & {
        mfa_secret?: unknown;
        mfa_recovery_codes?: unknown;
        temp_password_digest?: unknown;
        temp_password_cipher?: unknown;
      };
    return c.json({ success: true, user: safeUser });
  }
);

// Shared query shape for the audit log page and "My logs".
const AuditLogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  q: z.string().max(120).optional(),
  action: z.string().max(80).optional(),
  module: z.string().max(80).optional(),
  status: z.enum(['success', 'failed', 'needs_attention']).optional(),
  severity: z.enum(['info', 'warning', 'error']).optional(),
  actor: z.string().max(120).optional(),
  actorId: z.string().uuid().optional(),
  role: z.enum(['student', 'faculty', 'admin', 'system']).optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  sort: z.enum(['newest', 'oldest']).default('newest'),
  attention: z.enum(['true', 'false']).optional()
});

// Admin Audit Logs viewer. Also open to a second administrator with admin.logs.view.
admin.get(
  '/audit-logs',
  requireAuth,
  zValidator('query', AuditLogQuerySchema),
  async (c) => {
    if (!(await canOne(c, ['admin.logs.view']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view logs.');
    }
    try {
      const result = await queryAuditLogs(c.env, c.req.valid('query'));
      return c.json(result);
    } catch (error) {
      console.error('[audit-logs] query failed', error);
      return errorResponse(c, 500, 'DB_ERROR', 'Could not fetch audit logs.');
    }
  }
);

// Filter choices for the log page.
admin.get('/audit-logs/meta', requireAuth, async (c) => {
  if (!(await canOne(c, ['admin.logs.view']))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view logs.');
  }
  const supabase = getSupabase(c.env);
  const [{ data: logs }, { data: people }] = await Promise.all([
    supabase.from('audit_logs').select('action, entity, actor_id').order('created_at', { ascending: false }).limit(1000),
    supabase.from('profiles').select('id, name, role').neq('id', SYSTEM_ADMIN_ID).in('role', ['faculty', 'admin']).order('name').limit(200)
  ]);
  const actions = new Set<string>();
  const modules = new Set<string>();
  const actorIds = new Set<string>();
  for (const row of logs ?? []) {
    if (row.action) actions.add(row.action as string);
    if (row.entity) modules.add(row.entity as string);
    if (row.actor_id) actorIds.add(row.actor_id as string);
  }
  const actors = new Map<string, { id: string; name: string; role: string }>();
  for (const p of people ?? []) actors.set(p.id as string, { id: p.id as string, name: p.name as string, role: p.role as string });
  const unknown = [...actorIds].filter((id) => !actors.has(id));
  if (unknown.length > 0) {
    const { data: extra } = await supabase.from('profiles').select('id, name, role').in('id', unknown);
    for (const p of extra ?? []) actors.set(p.id as string, { id: p.id as string, name: p.name as string, role: p.role as string });
  }
  return c.json({
    actions: [...actions].sort(),
    modules: [...modules].sort(),
    actors: [...actors.values()].sort((a, b) => a.name.localeCompare(b.name))
  });
});

// Complete detail for one log entry, plus other entries from the same request.
admin.get('/audit-logs/:id', requireAuth, async (c) => {
  if (!(await canOne(c, ['admin.logs.view']))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view logs.');
  }
  const supabase = getSupabase(c.env);
  const id = c.req.param('id');
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return errorResponse(c, 400, 'INVALID_ID', 'Invalid log id.');
  }
  const { data: log, error } = await supabase
    .from('audit_logs')
    .select('*, profiles:actor_id(id, name, role, email)')
    .eq('id', id)
    .single();
  if (error || !log) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Log entry not found.');
  }

  const join = (log as { profiles?: { id?: string; name?: string; role?: string; email?: string } | null }).profiles;
  const { profiles: _profiles, ...rest } = log as Record<string, unknown>;
  let actorPermissions: PermissionKey[] = [];
  const actorRole = (join?.role || (rest.actor_role as string) || null) as string | null;
  if (actorRole === 'admin') actorPermissions = [...PERMISSION_KEYS];
  else if (actorRole === 'faculty' && join?.id) actorPermissions = await getGrantedPermissions(c.env, join.id);

  let related: Array<Record<string, unknown>> = [];
  if (rest.request_id) {
    const { data: siblings } = await supabase
      .from('audit_logs')
      .select('id, action, entity, entity_id, status, severity, error_message, created_at')
      .eq('request_id', rest.request_id as string)
      .order('created_at', { ascending: true })
      .limit(50);
    related = siblings ?? [];
  }

  const status = (rest.status as string | null) || undefined;
  return c.json({
    data: {
      ...rest,
      status,
      actor_name: (rest.actor_name as string | null) || join?.name || null,
      actor_role: actorRole,
      actor_email: join?.email || null,
      actor_permissions: actorPermissions
    },
    related
  });
});

// Excel-ready report rows. The browser builds the .xlsx file.
admin.get('/report/:kind', requireAuth, async (c) => {
  if (!(await canOne(c, ['admin.access.manage']))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to download reports.');
  }
  const kind = c.req.param('kind');
  const rows = kind === 'students' ? await studentRows(c.env) : kind === 'approvals' ? await approvalRows(c.env) : null;
  if (!rows) return errorResponse(c, 400, 'INVALID_REPORT', 'Unknown report. Use students or approvals.');
  c.executionCtx.waitUntil(logAudit(c, c.get('authUser').id, 'REPORT_DOWNLOAD', 'reports', kind, null, { rows: rows.length }));
  return c.json({ rows });
});

// Admin CSV Export (streaming)
admin.get('/export/:entity',
  requireAuth,
  async (c) => {
    const entity = c.req.param('entity');
    const canExport =
      (await canOne(c, ['admin.access.manage'])) ||
      (entity === 'events' && (await canOne(c, ['events.export'])));
    if (!canExport) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to export data.');
    }
    const adminUser = c.get('authUser');
    const supabase = getSupabase(c.env);

    if (['event_requests', 'events', 'event_audit_logs', 'audit_logs', 'profiles'].includes(entity)) {
      const { data, error } = await supabase.from(entity).select('*').limit(5000);
      if (error) {
        return errorResponse(c, 500, 'EXPORT_FAILED', 'Could not generate export.');
      }

      if (!data || data.length === 0) {
        return c.text('No records found for export.', 200);
      }

      // Never export MFA secrets or full profile pictures.
      const hidden = new Set([
        'mfa_secret',
        'mfa_recovery_codes',
        'temp_password_digest',
        'temp_password_cipher',
        'avatar_url'
      ]);
      const safeData = data.map((record) => {
        const clean: Record<string, unknown> = { ...record };
        for (const key of hidden) delete clean[key];
        return clean;
      });
      const keys = Object.keys(safeData[0]);
      const header = keys.join(',');
      const rows = safeData.map((record) => keys.map((k) => JSON.stringify(record[k])).join(','));
      const csv = [header, ...rows].join('\n');

      const filename = `${entity}_${new Date().toISOString().split('T')[0]}.csv`;
      c.res.headers.set('Content-Type', 'text/csv');
      c.res.headers.set('Content-Disposition', `attachment; filename="${filename}"`);

      await logAudit(c, adminUser.id, 'CSV_EXPORT', entity, `${data.length}`, null, { row_count: data.length });

      return c.text(csv);
    }

    return errorResponse(c, 400, 'INVALID_ENTITY', 'Unsupported export entity. Supported: event_requests, events, event_audit_logs, audit_logs, profiles.');
  }
);

// Bulk update students (admin, requires admin.access.manage). Students only.
admin.post(
  '/users/bulk-update',
  requireAuth,
  zValidator('json', BulkUpdateStudentsSchema),
  async (c) => {
    if (!(await canOne(c, ['admin.access.manage']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to change account access.');
    }
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    // Only students may be changed in bulk.
    const { data: targets, error: fetchErr } = await supabase
      .from('profiles')
      .select('id, role, name, email, status')
      .in('id', body.ids);
    if (fetchErr) {
      return errorResponse(c, 500, 'DB_ERROR', 'Could not load the selected accounts.');
    }
    const byId = new Map((targets || []).map((t: any) => [t.id, t]));
    const students = body.ids.filter((id) => {
      const t = byId.get(id);
      return t && t.role === 'student' && id !== SYSTEM_ADMIN_ID && id !== adminUser.id;
    });
    if (students.length === 0) {
      return errorResponse(c, 400, 'NO_VALID_TARGETS', 'No eligible student accounts were selected.');
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.year !== undefined && body.year !== null) updates.year = body.year;
    if (body.year === null) updates.year = null;
    // programType: undefined means not provided; null means clear (trigger defaults later on year change only)
    if (body.programType !== undefined) updates.program_type = body.programType;
    if (body.dept !== undefined && body.dept !== null) updates.dept = body.dept;
    if (body.dept === null) updates.dept = null;
    if (body.teamName !== undefined) updates.team_name = body.teamName;
    if (body.counsellorId !== undefined) updates.counsellor_id = body.counsellorId;
    if (body.status !== undefined) updates.status = body.status;

    // Only apply when at least one real field besides updated_at.
    const hasField = Object.keys(updates).length > 1;
    if (!hasField) {
      return errorResponse(c, 400, 'NO_CHANGES', 'Choose at least one field to change.');
    }

    if (body.counsellorId) {
      await supabase
        .from('profiles')
        .update({ is_counsellor: true, updated_at: new Date().toISOString() })
        .eq('id', body.counsellorId)
        .eq('role', 'faculty');
    }

    const { error: updateErr } = await supabase
      .from('profiles')
      .update(updates)
      .in('id', students);
    if (updateErr) {
      return errorResponse(c, 500, 'DB_ERROR', 'Could not update the selected students.');
    }

    await logAudit(c, adminUser.id, 'BULK_UPDATE_STUDENTS', 'profiles', students.join(','), null, { ids: students, changes: updates });
    return c.json({ success: true, updated: students.length });
  }
);

// Bulk remove students (admin only). Uses removePerson per student.
admin.post(
  '/users/bulk-delete',
  requireAuth,
  requireRole('admin'),
  zValidator('json', BulkDeleteStudentsSchema),
  async (c) => {
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    const { data: targets } = await supabase
      .from('profiles')
      .select('id, role, name, email')
      .in('id', body.ids);
    const students = (targets || []).filter((t: any) => t.role === 'student' && t.id !== SYSTEM_ADMIN_ID && t.id !== adminUser.id);

    let removed = 0;
    const failures: string[] = [];
    for (const t of students) {
      const res = await removePerson(c.env, t.id);
      if (res.ok) {
        removed += 1;
        await logAudit(c, adminUser.id, 'REMOVE_USER', 'profiles', t.id, { role: t.role, name: t.name, email: t.email }, res.summary, c.req.header('CF-Connecting-IP') || '');
      } else {
        failures.push(t.id);
      }
    }
    return c.json({ success: true, removed, failed: failures.length, failures });
  }
);

// Remove a person and their login. Linked requests, approvals, documents and
// files are deleted too, even when the person has history.
admin.delete('/users/:id', requireAuth, requireRole('admin'), async (c) => {
  const adminUser = c.get('authUser');
  const userId = c.req.param('id');
  const supabase = getSupabase(c.env);

  if (userId === adminUser.id) {
    return errorResponse(c, 400, 'SELF_REMOVE', 'You cannot remove your own account.');
  }
  if (userId === SYSTEM_ADMIN_ID) {
    return errorResponse(c, 400, 'PROTECTED_ACCOUNT', 'The system administrator account is protected.');
  }
  const { data: target } = await supabase.from('profiles').select('id, role, name, email').eq('id', userId).single();
  if (!target) {
    return errorResponse(c, 404, 'USER_NOT_FOUND', 'User not found.');
  }
  if (target.role === 'admin') {
    return errorResponse(c, 400, 'ADMIN_REMOVE', 'Admin accounts cannot be removed here.');
  }

  const removed = await removePerson(c.env, userId);
  if (!removed.ok) {
    console.error('REMOVE_USER failed:', removed.message);
    return errorResponse(c, 500, 'REMOVE_FAILED', 'Could not remove this account.');
  }

  await logAudit(c, adminUser.id, 'REMOVE_USER', 'profiles', userId, { role: target.role, name: target.name, email: target.email }, removed.summary, c.req.header('CF-Connecting-IP') || '');
  return c.json({ success: true, removed: removed.summary });
});

// Show the temporary password again until the faculty member replaces it.
admin.get('/users/:id/temp-password', requireAuth, async (c) => {
  if (!(await canOne(c, ['admin.accounts.reset']))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view temporary passwords.');
  }
  const adminUser = c.get('authUser');
  const userId = c.req.param('id');
  if (userId === SYSTEM_ADMIN_ID) {
    return errorResponse(c, 403, 'PROTECTED_ACCOUNT', 'The system administrator account is protected.');
  }
  const supabase = getSupabase(c.env);

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, email, must_change_password, temp_password_cipher, temp_password_expires_at')
    .eq('id', userId)
    .single();

  if (!profile || profile.role !== 'faculty') {
    return errorResponse(c, 404, 'NOT_FOUND', 'Faculty user not found.');
  }
  if (!profile.must_change_password || !profile.temp_password_cipher) {
    return errorResponse(c, 404, 'NO_TEMP_PASSWORD', 'No temporary password is stored. Use Reset MFA to issue a new one.');
  }
  if (profile.temp_password_expires_at && new Date(profile.temp_password_expires_at) < new Date()) {
    return errorResponse(c, 410, 'TEMP_PASSWORD_EXPIRED', 'The temporary password has expired. Reset MFA to issue a new one.');
  }

  const password = await decryptSecret(c.env, profile.temp_password_cipher);
  if (!password) {
    return errorResponse(c, 500, 'DECRYPT_FAILED', 'Could not read the temporary password.');
  }

  await logAudit(c, adminUser.id, 'VIEW_TEMP_PASSWORD', 'profiles', userId, null, null);

  return c.json({
    email: profile.email,
    temporaryPassword: password,
    expiresAt: profile.temp_password_expires_at
  });
});

// ---------------------------------------------------------------------------
// Approval hierarchy
// ---------------------------------------------------------------------------
admin.get('/approval-steps', requireAuth, requireRole('admin'), async (c) => {
  const supabase = getSupabase(c.env);
  const { data, error } = await supabase
    .from('approval_steps')
    .select('*')
    .order('request_type', { ascending: true })
    .order('step_order', { ascending: true });
  if (error) {
    return errorResponse(c, 500, 'DB_ERROR', 'Could not load the approval hierarchy.');
  }
  const faculty = await listFaculty(c.env);
  return c.json({ data: data || [], faculty });
});

admin.post(
  '/approval-steps',
  requireAuth,
  requireRole('admin'),
  zValidator('json', ApprovalStepSchema),
  async (c) => {
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    const { data, error } = await supabase
      .from('approval_steps')
      .insert({
        request_type: body.requestType,
        step_order: body.stepOrder,
        approver_key: body.approverKey,
        call_sign: body.callSign,
        active: body.active ?? true
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return errorResponse(c, 409, 'DUPLICATE_STEP', 'This approver already has a step for this request type.');
      }
      return errorResponse(c, 500, 'DB_ERROR', 'Could not add the approval step.');
    }

    await logAudit(c, adminUser.id, 'CREATE_APPROVAL_STEP', 'approval_steps', data.id, null, data);
    return c.json({ success: true, step: data }, 201);
  }
);

admin.patch(
  '/approval-steps/:id',
  requireAuth,
  requireRole('admin'),
  zValidator('json', UpdateApprovalStepSchema),
  async (c) => {
    const adminUser = c.get('authUser');
    const id = c.req.param('id');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.stepOrder !== undefined) updates.step_order = body.stepOrder;
    if (body.approverKey !== undefined) updates.approver_key = body.approverKey;
    if (body.callSign !== undefined) updates.call_sign = body.callSign;
    if (body.active !== undefined) updates.active = body.active;

    const { data: existing } = await supabase.from('approval_steps').select('*').eq('id', id).single();
    if (!existing) {
      return errorResponse(c, 404, 'NOT_FOUND', 'Approval step not found.');
    }

    const { data, error } = await supabase
      .from('approval_steps')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return errorResponse(c, 409, 'DUPLICATE_STEP', 'This approver already has a step for this request type.');
      }
      return errorResponse(c, 500, 'DB_ERROR', 'Could not update the approval step.');
    }

    await logAudit(c, adminUser.id, 'UPDATE_APPROVAL_STEP', 'approval_steps', id, existing, data);
    return c.json({ success: true, step: data });
  }
);

admin.delete('/approval-steps/:id', requireAuth, requireRole('admin'), async (c) => {
  const adminUser = c.get('authUser');
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  const { data: existing } = await supabase.from('approval_steps').select('*').eq('id', id).single();
  if (!existing) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Approval step not found.');
  }

  await supabase.from('approval_steps').delete().eq('id', id);
  await logAudit(c, adminUser.id, 'DELETE_APPROVAL_STEP', 'approval_steps', id, existing, null);
  return c.json({ success: true });
});

// Secure, auditable MFA reset. The faculty member must enrol again.
admin.post('/users/:id/mfa-reset', requireAuth, async (c) => {
  if (!(await canOne(c, ['admin.accounts.reset']))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to reset accounts.');
  }
  const adminUser = c.get('authUser');
  const userId = c.req.param('id');
  if (userId === SYSTEM_ADMIN_ID) {
    return errorResponse(c, 403, 'PROTECTED_ACCOUNT', 'The system administrator account is protected.');
  }
  const supabase = getSupabase(c.env);

  const { data: existing } = await supabase.from('profiles').select('*').eq('id', userId).single();
  if (!existing || existing.role !== 'faculty') {
    return errorResponse(c, 404, 'NOT_FOUND', 'Faculty user not found.');
  }

  const temporaryPassword = generateTemporaryPassword();
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

  const { error: authErr } = await supabase.auth.admin.updateUserById(userId, {
    password: temporaryPassword
  });
  if (authErr) {
    return errorResponse(c, 400, 'AUTH_UPDATE_FAILED', authErr.message || 'Could not reset the login.');
  }

  await supabase
    .from('profiles')
    .update({
      mfa_enabled: false,
      mfa_secret: null,
      mfa_enrolled_at: null,
      mfa_recovery_codes: [],
      must_change_password: true,
      temp_password_expires_at: expiresAt,
      temp_password_cipher: await encryptSecret(c.env, temporaryPassword),
      temp_password_digest: await sha256Hex(`temp:${temporaryPassword}`),
      onboarding_completed_at: null,
      updated_at: new Date().toISOString()
    })
    .eq('id', userId);

  await logAudit(c, adminUser.id, 'FACULTY_MFA_RESET', 'profiles', userId, {
    mfa_enabled: existing.mfa_enabled
  }, {
    mfa_enabled: false,
    temporaryPasswordIssued: true
  });

  return c.json({
    success: true,
    temporaryPassword,
    temporaryPasswordExpiresAt: expiresAt,
    message: 'MFA reset. Give the faculty member the new temporary password.'
  });
});


export default admin;
