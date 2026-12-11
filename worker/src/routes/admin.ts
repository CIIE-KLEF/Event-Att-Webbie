import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  CreateFacultySchema,
  UpdateProfileStatusSchema,
  PaginationQuerySchema,
  ApprovalStepSchema,
  UpdateApprovalStepSchema,
  ImportStudentsSchema,
  FacultyDesignationSchema
} from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse, mapSupabaseError } from '../utils/response';
import { listFaculty } from '../services/approvals';
import type { Env } from '../config';

const admin = new Hono<{ Bindings: Env }>();

// Strong, unique temporary password for a new faculty account.
function generateTemporaryPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  const raw = Array.from(bytes, (b) => b.toString(36)).join('').slice(0, 8);
  return `Ciie#${raw}${Math.floor(Math.random() * 90 + 10)}aA`;
}

admin.get(
  '/users',
  requireAuth,
  requireRole('admin'),
  zValidator('query', PaginationQuerySchema),
  async (c) => {
    const { limit, cursor, status, search } = c.req.valid('query');
    const supabase = getSupabase(c.env);

    let query = supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(limit);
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
      data: (data || []).map(({ mfa_secret, mfa_recovery_codes, temp_password_digest, ...rest }) => rest),
      nextCursor,
      hasMore: !!nextCursor
    });
  }
);

// Admin Create Faculty Account
admin.post(
  '/faculty',
  requireAuth,
  requireRole('admin'),
  rateLimit({ max: 10, windowSeconds: 60 }),
  zValidator('json', CreateFacultySchema),
  async (c) => {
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
      designation: body.designation,
      is_counsellor: body.isCounsellor ?? false,
      must_change_password: true,
      temp_password_expires_at: expiresAt,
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
  requireRole('admin'),
  zValidator('json', UpdateProfileStatusSchema),
  async (c) => {
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const userId = c.req.param('id');
    const supabase = getSupabase(c.env);

    const { data: existing, error: fetchErr } = await supabase.from('profiles').select('*').eq('id', userId).single();
    if (fetchErr || !existing) {
      return errorResponse(c, 404, 'USER_NOT_FOUND', 'User not found.');
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString()
    };
    if (body.status !== undefined) updates.status = body.status;
    if (body.role !== undefined) updates.role = body.role;
    if (body.designation !== undefined) updates.designation = body.designation;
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

    const { mfa_secret, mfa_recovery_codes, temp_password_digest, ...safeUser } = updated as typeof updated & {
      mfa_secret?: unknown;
      mfa_recovery_codes?: unknown;
      temp_password_digest?: unknown;
    };
    return c.json({ success: true, user: safeUser });
  }
);

// Admin Audit Logs viewer
admin.get(
  '/audit-logs',
  requireAuth,
  requireRole('admin'),
  zValidator('query', PaginationQuerySchema),
  async (c) => {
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

// Admin CSV Export (streaming)
admin.get(
  '/export/:entity',
  requireAuth,
  requireRole('admin'),
  async (c) => {
    const adminUser = c.get('authUser');
    const entity = c.req.param('entity');
    const supabase = getSupabase(c.env);

    if (['event_requests', 'medical_requests', 'audit_logs', 'profiles'].includes(entity)) {
      const { data, error } = await supabase.from(entity).select('*').limit(5000);
      if (error) {
        return errorResponse(c, 500, 'EXPORT_FAILED', 'Could not generate export.');
      }

      if (!data || data.length === 0) {
        return c.text('No records found for export.', 200);
      }

      const keys = Object.keys(data[0]);
      const header = keys.join(',');
      const rows = data.map((record) => keys.map((k) => JSON.stringify(record[k])).join(','));
      const csv = [header, ...rows].join('\n');

      const filename = `${entity}_${new Date().toISOString().split('T')[0]}.csv`;
      c.res.headers.set('Content-Type', 'text/csv');
      c.res.headers.set('Content-Disposition', `attachment; filename="${filename}"`);

      await logAudit(c.env, adminUser.id, 'CSV_EXPORT', entity, `${data.length}`, null, { row_count: data.length });

      return c.text(csv);
    }

    return errorResponse(c, 400, 'INVALID_ENTITY', 'Unsupported export entity. Supported: event_requests, medical_requests, audit_logs, profiles.');
  }
);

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
admin.post('/users/:id/mfa-reset', requireAuth, requireRole('admin'), async (c) => {
  const adminUser = c.get('authUser');
  const userId = c.req.param('id');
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

// ---------------------------------------------------------------------------
// Excel import: students with counsellor and team details
// ---------------------------------------------------------------------------
admin.post(
  '/import/students',
  requireAuth,
  requireRole('admin'),
  rateLimit({ max: 5, windowSeconds: 60 }),
  zValidator('json', ImportStudentsSchema),
  async (c) => {
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);
    const defaultPassword = body.defaultPassword || 'Ciie@2026';

    const faculty = await listFaculty(c.env);
    const byEmail = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const f of faculty) {
      if (f.email) byEmail.set(f.email.toLowerCase(), f.id);
      byName.set(f.name.trim().toLowerCase(), f.id);
    }

    const result = {
      created: 0,
      updated: 0,
      failed: 0,
      errors: [] as Array<{ row: number; email: string; message: string }>
    };

    for (let i = 0; i < body.rows.length; i += 1) {
      const row = body.rows[i];
      const rowNumber = i + 1;

      let counsellorId: string | null = null;
      if (row.counsellor) {
        const needle = row.counsellor.trim().toLowerCase();
        counsellorId = byEmail.get(needle) || byName.get(needle) || null;
      }

      const base = {
        name: row.name,
        dept: row.dept || 'General',
        student_id: row.studentId || null,
        year: row.year || null,
        phone: row.phone || null,
        team_name: row.teamName || null,
        counsellor_id: counsellorId,
        email: row.email
      };

      const { data: existing } = await supabase
        .from('profiles')
        .select('id')
        .eq('email', row.email)
        .maybeSingle();

      if (existing) {
        const { error } = await supabase
          .from('profiles')
          .update({ ...base, updated_at: new Date().toISOString() })
          .eq('id', existing.id);
        if (error) {
          result.failed += 1;
          result.errors.push({ row: rowNumber, email: row.email, message: error.message });
        } else {
          result.updated += 1;
        }
        continue;
      }

      const { data: userData, error: userErr } = await supabase.auth.admin.createUser({
        email: row.email,
        password: defaultPassword,
        email_confirm: true
      });

      if (userErr || !userData?.user) {
        result.failed += 1;
        result.errors.push({
          row: rowNumber,
          email: row.email,
          message: userErr?.message || 'Could not create the login account.'
        });
        continue;
      }

      const { error: profileErr } = await supabase.from('profiles').insert({
        id: userData.user.id,
        role: 'student',
        status: 'active',
        ...base
      });

      if (profileErr) {
        await supabase.auth.admin.deleteUser(userData.user.id);
        result.failed += 1;
        result.errors.push({ row: rowNumber, email: row.email, message: profileErr.message });
        continue;
      }

      result.created += 1;
    }

    await logAudit(c.env, adminUser.id, 'IMPORT_STUDENTS', 'profiles', 'bulk', null, {
      created: result.created,
      updated: result.updated,
      failed: result.failed
    });

    return c.json({ success: true, ...result });
  }
);

export default admin;
