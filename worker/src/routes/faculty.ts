import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { getSupabase } from '../services/db';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import { logAudit } from '../services/audit';
import { historyCount } from '../services/removal';
import { studentRows, approvalRows } from '../services/reports';
import type { Env } from '../config';

const faculty = new Hono<{ Bindings: Env }>();

const StudentsQuerySchema = z.object({
  year: z.string().max(30).optional(),
  search: z.string().max(100).optional(),
  counsellorId: z.string().uuid().optional()
});

function yearKey(value: string | null | undefined): 'first' | 'second' | 'third' | 'fourth' | 'other' {
  const text = (value || '').toLowerCase();
  if (/^(1|i|first|1st)/.test(text)) return 'first';
  if (/^(2|ii|second|2nd)/.test(text)) return 'second';
  if (/^(3|iii|third|3rd)/.test(text)) return 'third';
  if (/^(4|iv|fourth|4th)/.test(text)) return 'fourth';
  return 'other';
}

// Assigned students for the signed-in counsellor. Faculty can only read their
// own allocation; an administrator may name any counsellor.
faculty.get(
  '/students',
  requireAuth,
  requireRole('faculty', 'admin'),
  zValidator('query', StudentsQuerySchema),
  async (c) => {
    const profile = c.get('profile');
    const user = c.get('authUser');
    const { year, search, counsellorId } = c.req.valid('query');
    const supabase = getSupabase(c.env);

    const ownerId = profile.role === 'admin' ? counsellorId || null : user.id;
    const owner = profile.role === 'admin'
      ? ownerId
      : user.id;

    // A counsellor sees only students assigned to them.
    let query = supabase
      .from('profiles')
      .select('id, name, email, dept, student_id, year, phone, team_name, status, counsellor_id')
      .eq('role', 'student')
      .order('name', { ascending: true });

    if (profile.role === 'admin' && !owner) {
      // Admin overview: every student.
    } else {
      query = query.eq('counsellor_id', owner);
    }

    if (search) {
      const term = search.replace(/[%,()]/g, '');
      query = query.or(`name.ilike.%${term}%,student_id.ilike.%${term}%,email.ilike.%${term}%,dept.ilike.%${term}%`);
    }

    const { data, error } = await query;
    if (error) {
      return errorResponse(c, 500, 'DB_ERROR', 'Could not load the assigned students.');
    }

    const students = (data || []).filter((s) => {
      if (!year) return true;
      return yearKey(s.year) === yearKey(year);
    });

    const counts = { all: students.length, first: 0, second: 0, third: 0, fourth: 0, other: 0 };
    for (const s of students) {
      counts[yearKey(s.year)] += 1;
    }

    return c.json({ data: students, counts });
  }
);

// Faculty can look up one of their own students.
faculty.get('/students/:id', requireAuth, requireRole('faculty', 'admin'), async (c) => {
  const profile = c.get('profile');
  const user = c.get('authUser');
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  const { data, error } = await supabase
    .from('profiles')
    .select('id, name, email, dept, student_id, year, phone, team_name, status, counsellor_id')
    .eq('id', id)
    .eq('role', 'student')
    .single();

  if (error || !data) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Student not found.');
  }
  if (profile.role !== 'admin' && data.counsellor_id !== user.id) {
    return errorResponse(c, 403, 'FORBIDDEN', 'This student is not assigned to you.');
  }

  const [events, medicals] = await Promise.all([
    supabase
      .from('event_requests')
      .select('id, event_name, status, created_at')
      .eq('student_id', id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('medical_requests')
      .select('id, reason, status, created_at')
      .eq('student_id', id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(10)
  ]);

  return c.json({
    student: data,
    requests: [
      ...(events.data || []).map((r) => ({ ...r, requestType: 'event' as const })),
      ...(medicals.data || []).map((r) => ({ ...r, requestType: 'medical' as const }))
    ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  });
});

// A counsellor may remove only a student assigned to them.
faculty.delete('/students/:id', requireAuth, requireRole('faculty', 'admin'), async (c) => {
  const profile = c.get('profile');
  const user = c.get('authUser');
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  const { data: student } = await supabase
    .from('profiles')
    .select('id, role, name, email, counsellor_id')
    .eq('id', id)
    .eq('role', 'student')
    .single();
  if (!student) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Student not found.');
  }
  if (profile.role !== 'admin' && student.counsellor_id !== user.id) {
    return errorResponse(c, 403, 'FORBIDDEN', 'This student is not assigned to you.');
  }

  const used = await historyCount(supabase, id);
  if (used > 0) {
    return errorResponse(c, 409, 'HAS_HISTORY', `This student has ${used} linked request record(s). It cannot be removed without losing history.`);
  }

  const { error } = await supabase.auth.admin.deleteUser(id);
  if (error) {
    return errorResponse(c, 500, 'REMOVE_FAILED', 'Could not remove this student.');
  }
  await logAudit(c.env, user.id, 'REMOVE_STUDENT', 'profiles', id, { name: student.name, email: student.email }, null, c.req.header('CF-Connecting-IP') || '');
  return c.json({ success: true });
});

// Counsellors download their own students; approvers download their own decisions.
faculty.get('/report/:kind', requireAuth, requireRole('faculty', 'admin'), async (c) => {
  const user = c.get('authUser');
  const kind = c.req.param('kind');
  const rows = kind === 'students'
    ? await studentRows(c.env, user.id)
    : kind === 'approvals'
      ? await approvalRows(c.env, user.id)
      : null;
  if (!rows) return errorResponse(c, 400, 'INVALID_REPORT', 'Unknown report. Use students or approvals.');
  c.executionCtx.waitUntil(logAudit(c.env, user.id, 'REPORT_DOWNLOAD', 'reports', kind, null, { rows: rows.length }));
  return c.json({ rows });
});

export default faculty;
