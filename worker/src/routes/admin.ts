import { Hono, type Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  CreateFacultySchema,
  UpdateProfileStatusSchema,
  PaginationQuerySchema,
  ApprovalStepSchema,
  UpdateApprovalStepSchema,
  SYSTEM_ADMIN_ID,
  type PermissionKey
} from '@cii/shared';
import { hasPermission } from '../services/permissions';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse, mapSupabaseError } from '../utils/response';
import { listFaculty } from '../services/approvals';
import { encryptSecret, decryptSecret } from '../services/secrets';
import { removePerson } from '../services/removal';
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
    .select('id, role, status, name, dept, email, avatar_url, display_name, emp_id, student_id, year, phone, team_name, counsellor_id, is_counsellor, designation, must_change_password, mfa_enabled, created_at, updated_at')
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

    const finalPassword = body.initialPassword || generateTemporaryPassword();
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    const { data: userData, error: userErr } = await supabase.auth.admin.createUser({
      email: body.email,
      password: finalPassword,
      email_confirm: true
    });

    if (userErr || !userData) {
      await logAudit(c.env, adminUser.id, 'CREATE_FACULTY_FAILED', 'auth', body.email, null, { error: userErr?.message });
      return errorResponse(c, 400, 'USER_CREATION_FAILED', `Could not create user: ${userErr?.message || 'Unknown error'}`);
    }

    const { error: profileErr } = await supabase.from('profiles').insert({
      id: userData.user.id,
      role: 'faculty',
      designation: await canonicalDesignation(c.env, body.designation),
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
      email: body.email
    });

    if (profileErr) {
      await supabase.auth.admin.deleteUser(userData.user.id);
      return errorResponse(c, 500, 'PROFILE_CREATION_FAILED', 'Could not create faculty profile.');
    }

    await logAudit(
      c.env,
      adminUser.id,
      'CREATE_FACULTY',
      'profiles',
      userData.user.id,
      null,
      { role: 'faculty', designation: body.designation, name: body.name, dept: body.dept },
      c.req.header('CF-Connecting-IP') || ''
    );

    return c.json(
      {
        success: true,
        message: `Faculty account created for ${body.email}`,
        temporaryPassword: finalPassword,
        temporaryPasswordExpiresAt: expiresAt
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
      c.env,
      adminUser.id,
      'UPDATE_PROFILE',
      'profiles',
      userId,
      existing,
      updated,
      c.req.header('CF-Connecting-IP') || ''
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

// Admin Audit Logs viewer. Also open to a second administrator with admin.logs.view.
admin.get(
  '/audit-logs',
  requireAuth,
  zValidator('query', PaginationQuerySchema),
  async (c) => {
    if (!(await canOne(c, ['admin.logs.view']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view logs.');
    }
    const { limit, cursor } = c.req.valid('query');
    const supabase = getSupabase(c.env);

    let query = supabase
      .from('audit_logs')
      .select('*, profiles:actor_id(id, name)')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (cursor) {
      query = query.lt('created_at', cursor);
    }

    const { data, error } = await query;
    if (error) {
      return errorResponse(c, 500, 'DB_ERROR', 'Could not fetch audit logs.');
    }

    const nextCursor = data && data.length === limit ? data[data.length - 1].created_at : null;

    return c.json({
      data: (data || []).map((l) => ({ ...l, actor_name: l.profiles?.name })),
      nextCursor,
      hasMore: !!nextCursor
    });
  }
);

// Excel-ready report rows. The browser builds the .xlsx file.
admin.get('/report/:kind', requireAuth, async (c) => {
  if (!(await canOne(c, ['admin.access.manage']))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to download reports.');
  }
  const kind = c.req.param('kind');
  const rows = kind === 'students' ? await studentRows(c.env) : kind === 'approvals' ? await approvalRows(c.env) : null;
  if (!rows) return errorResponse(c, 400, 'INVALID_REPORT', 'Unknown report. Use students or approvals.');
  c.executionCtx.waitUntil(logAudit(c.env, c.get('authUser').id, 'REPORT_DOWNLOAD', 'reports', kind, null, { rows: rows.length }));
  return c.json({ rows });
});

// Admin CSV Export (streaming)
admin.get(
  '/export/:entity',
  requireAuth,
  async (c) => {
    if (!(await canOne(c, ['admin.access.manage']))) {
      return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to export data.');
    }
    const adminUser = c.get('authUser');
    const entity = c.req.param('entity');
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

      await logAudit(c.env, adminUser.id, 'CSV_EXPORT', entity, `${data.length}`, null, { row_count: data.length });

      return c.text(csv);
    }

    return errorResponse(c, 400, 'INVALID_ENTITY', 'Unsupported export entity. Supported: event_requests, events, event_audit_logs, audit_logs, profiles.');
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

  await logAudit(c.env, adminUser.id, 'REMOVE_USER', 'profiles', userId, { role: target.role, name: target.name, email: target.email }, removed.summary, c.req.header('CF-Connecting-IP') || '');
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

  await logAudit(c.env, adminUser.id, 'VIEW_TEMP_PASSWORD', 'profiles', userId, null, null);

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

    await logAudit(c.env, adminUser.id, 'CREATE_APPROVAL_STEP', 'approval_steps', data.id, null, data);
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

    await logAudit(c.env, adminUser.id, 'UPDATE_APPROVAL_STEP', 'approval_steps', id, existing, data);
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
  await logAudit(c.env, adminUser.id, 'DELETE_APPROVAL_STEP', 'approval_steps', id, existing, null);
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

  await logAudit(c.env, adminUser.id, 'FACULTY_MFA_RESET', 'profiles', userId, {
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
