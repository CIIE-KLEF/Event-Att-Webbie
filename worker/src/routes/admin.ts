import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  CreateFacultySchema,
  UpdateProfileStatusSchema,
  PaginationQuerySchema
} from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse, mapSupabaseError } from '../utils/response';
import type { Env } from '../config';

const admin = new Hono<{ Bindings: Env }>();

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
      query = query.or(`name.ilike.%${term}%,dept.ilike.%${term}%`);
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
      data: data || [],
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

    // Generate secure random password if not supplied
    const finalPassword = body.initialPassword || `Ciie-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // 1. Create auth.user
    const { data: userData, error: userErr } = await supabase.auth.admin.createUser({
      email: body.email,
      password: finalPassword,
      email_confirm: true
    });

    if (userErr || !userData) {
      await logAudit(c.env, adminUser.id, 'CREATE_FACULTY_FAILED', 'auth', body.email, null, { error: userErr?.message });
      return errorResponse(c, 400, 'USER_CREATION_FAILED', `Could not create user: ${userErr?.message || 'Unknown error'}`);
    }

    // 2. Create profile
    const { error: profileErr } = await supabase.from('profiles').insert({
      id: userData.user.id,
      role: 'faculty',
      faculty_designation: body.facultyDesignation,
      status: 'active',
      name: body.name,
      dept: body.dept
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
      { role: 'faculty', designation: body.facultyDesignation, name: body.name, dept: body.dept },
      c.req.header('CF-Connecting-IP') || ''
    );

    return c.json({ success: true, message: `Faculty account created for ${body.email}`, temporaryPassword: finalPassword }, 201);
  }
);

// Admin Update Profile Status / Role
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
    if (body.facultyDesignation !== undefined) updates.faculty_designation = body.facultyDesignation;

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

    return c.json({ success: true, user: updated });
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
      const rows = data.map((record) =>
        keys.map((k) => JSON.stringify(record[k])).join(',')
      );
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

export default admin;
