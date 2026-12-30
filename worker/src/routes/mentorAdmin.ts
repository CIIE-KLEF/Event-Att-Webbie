import { Hono, type Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  AssignMentorSchema,
  MentorImportSchema,
  ReportKindSchema,
  ELIGIBLE_BATCHES,
  buildParticipationAnalytics,
  buildReportRows,
  filterParticipationRecords,
  buildAnalyticsOptions,
  isPrimaryAdmin,
  type ParticipationFilters
} from '@cii/shared';
import { getSupabase } from '../services/db';
import { requireAuth } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import { logAudit } from '../services/audit';
import {
  loadActiveMappings,
  loadEligibleStudents,
  loadMentorFaculty,
  loadParticipationDataset,
  loadProfileNames
} from '../services/participation';
import mentorImport from './mentorImport';
import type { Env } from '../config';

const mentorAdmin = new Hono<{ Bindings: Env }>();

// Primary administrator only. A second administrator (faculty with admin.*
// permissions), normal faculty and students are refused here.
mentorAdmin.use('*', requireAuth, async (c, next) => {
  const profile = c.get('profile');
  if (!isPrimaryAdmin(profile)) {
    return errorResponse(c, 403, 'FORBIDDEN', 'Only the primary administrator can use mentor analytics and mentor mapping.');
  }
  await next();
});

const FilterQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  batch: z.enum(['all', 'Y23', 'Y24', 'Y25']).optional(),
  mentorId: z.string().max(80).optional(),
  eventKey: z.string().max(400).optional(),
  category: z.string().max(100).optional(),
  search: z.string().max(100).optional(),
  studentId: z.string().uuid().optional()
});

function toFilters(q: z.infer<typeof FilterQuerySchema>): ParticipationFilters {
  return {
    from: q.from || null,
    to: q.to || null,
    batch: q.batch || 'all',
    mentorId: q.mentorId || null,
    eventKey: q.eventKey || null,
    category: q.category || null,
    search: q.search || null,
    studentId: q.studentId || null
  };
}

// 1. Participation analytics for all eligible batches
mentorAdmin.get('/analytics', zValidator('query', FilterQuerySchema), async (c) => {
  const q = c.req.valid('query');
  const dataset = await loadParticipationDataset(c.env);
  const filtered = filterParticipationRecords(dataset.records, toFilters(q));
  const analytics = buildParticipationAnalytics(filtered);
  const options = buildAnalyticsOptions(
    dataset.records,
    dataset.mentors.map((m) => ({ id: m.id, name: m.display_name || m.name }))
  );
  // Include every eligible student with an active mentor, even with no events,
  // so the mentor filter list stays stable.
  return c.json({
    analytics,
    records: filtered,
    options,
    filters: toFilters(q),
    scope: { batches: ELIGIBLE_BATCHES, eligibleStudents: dataset.students.size },
    generatedAt: new Date().toISOString()
  });
});

// 2. Participation report rows (Excel and CSV are built in the browser)
mentorAdmin.get(
  '/analytics/report',
  zValidator('query', FilterQuerySchema.extend({ kind: ReportKindSchema.default('complete') })),
  async (c) => {
    const q = c.req.valid('query');
    const dataset = await loadParticipationDataset(c.env);
    const filtered = filterParticipationRecords(dataset.records, toFilters(q));
    const rows = buildReportRows(filtered, q.kind);
    c.executionCtx.waitUntil(
      logAudit(c, c.get('authUser').id, 'MENTOR_ANALYTICS_REPORT', 'reports', q.kind, null, { rows: rows.length, kind: q.kind })
    );
    return c.json({ rows, kind: q.kind });
  }
);

// 3. Mentor mapping overview: eligible students, mentors with counts, history
mentorAdmin.get('/mappings', async (c) => {
  const supabase = getSupabase(c.env);
  const [students, studentsAll, mappings, allMappings, mentors] = await Promise.all([
    loadEligibleStudents(c.env),
    loadEligibleStudents(c.env),
    loadActiveMappings(c.env),
    supabase
      .from('mentor_mappings')
      .select('id, student_id, mentor_id, active, assigned_at, unassigned_at, assigned_by, unassigned_by, note')
      .order('assigned_at', { ascending: false })
      .limit(500),
    loadMentorFaculty(c.env)
  ]);

  // Active mappings only for eligible students.
  const eligibleIds = new Set(studentsAll.map((s) => s.id));
  const activeByStudent = new Map<string, (typeof mappings)[number]>();
  for (const m of mappings) {
    if (eligibleIds.has(m.student_id)) activeByStudent.set(m.student_id, m);
  }
  const mentorName = new Map<string, string>();
  for (const m of mentors) mentorName.set(m.id, m.display_name || m.name);
  const mentorById = new Map(mentors.map((m) => [m.id, m]));

  const mentorRows = mentors.map((m) => ({
    id: m.id,
    name: m.name,
    displayName: m.display_name || m.name,
    email: m.email,
    empId: m.emp_id,
    dept: m.dept,
    designation: m.designation,
    assignedCount: [...activeByStudent.values()].filter((row) => row.mentor_id === m.id).length
  }));

  const studentRows = students.map((s) => {
    const mapping = activeByStudent.get(s.id);
    return {
      id: s.id,
      name: s.name,
      registrationId: s.student_id || '',
      batch: s.batch,
      dept: s.dept || '',
      email: s.email || '',
      status: s.status || '',
      mentorId: mapping?.mentor_id || null,
      mentorName: mapping?.mentor_id ? mentorName.get(mapping.mentor_id) || 'Mentor' : null,
      assignedAt: mapping?.assigned_at || null
    };
  });

  const counts = {
    eligible: studentRows.length,
    mapped: studentRows.filter((s) => s.mentorId).length,
    unmapped: studentRows.filter((s) => !s.mentorId).length,
    Y23: studentRows.filter((s) => s.batch === 'Y23').length,
    Y24: studentRows.filter((s) => s.batch === 'Y24').length,
    Y25: studentRows.filter((s) => s.batch === 'Y25').length
  };

  const historyRows = (allMappings.data || []).slice(0, 200);
  const personIds = [
    ...historyRows.map((h) => h.student_id as string),
    ...historyRows.map((h) => h.mentor_id as string),
    ...historyRows.map((h) => h.assigned_by as string).filter(Boolean),
    ...historyRows.map((h) => h.unassigned_by as string).filter(Boolean)
  ];
  const names = await loadProfileNames(c.env, personIds);
  const history = historyRows.map((h) => ({
    id: h.id,
    studentId: h.student_id,
    studentName: names.get(h.student_id as string)?.name || 'Student',
    mentorId: h.mentor_id,
    mentorName: names.get(h.mentor_id as string)?.display_name || names.get(h.mentor_id as string)?.name || 'Mentor',
    active: !!h.active,
    action: h.active
      ? h.note && /reassign/i.test(String(h.note))
        ? 'reassigned'
        : 'assigned'
      : h.note && /^reassign/i.test(String(h.note))
        ? 'reassigned'
        : 'removed',
    assignedAt: h.assigned_at,
    unassignedAt: h.unassigned_at,
    byName: h.unassigned_by
      ? names.get(h.unassigned_by as string)?.name || 'Administrator'
      : h.assigned_by
        ? names.get(h.assigned_by as string)?.name || 'Administrator'
        : 'System',
    note: h.note || ''
  }));

  return c.json({
    students: studentRows,
    mentors: mentorRows,
    counts,
    history,
    mentorById: Object.fromEntries(mentors.map((m) => [m.id, { id: m.id, name: m.display_name || m.name, email: m.email }]))
  });
});

interface AssignOutcome {
  assigned: number;
  reassigned: number;
  skipped: number;
  errors: Array<{ studentId: string; studentName?: string; message: string }>;
}

async function assignStudentsToMentor(
  c: Context<{ Bindings: Env }>,
  adminId: string,
  mentorId: string,
  studentIds: string[],
  outcomes: AssignOutcome,
  source: string
): Promise<void> {
  // One eligibility load, one mapping load and one transactional write for the whole
  // batch. The earlier per-student loop made several queries per student, which
  // timed out on large imports.
  const env: Env = c.env;
  const supabase = getSupabase(env);
  const eligible = new Map((await loadEligibleStudents(env)).map((s) => [s.id, s]));
  const active = new Map((await loadActiveMappings(env)).map((m) => [m.student_id, m]));

  const ends: Array<Record<string, unknown>> = [];
  const inserts: Array<Record<string, unknown>> = [];
  let assigned = 0;
  let reassigned = 0;
  let skipped = 0;
  for (const studentId of [...new Set(studentIds)]) {
    const student = eligible.get(studentId);
    if (!student) {
      outcomes.errors.push({ studentId, message: 'Student is not an eligible Y23/Y24/Y25 student.' });
      continue;
    }
    const current = active.get(studentId);
    if (current && current.mentor_id === mentorId) {
      skipped += 1;
      continue;
    }
    if (current) {
      ends.push({ mapping_id: current.id, student_id: studentId, mentor_id: current.mentor_id, action: 'reassigned' });
      inserts.push({ student_id: studentId, mentor_id: mentorId, action: 'reassigned', old_mapping_id: current.id, old_mentor_id: current.mentor_id });
      reassigned += 1;
    } else {
      inserts.push({ student_id: studentId, mentor_id: mentorId, action: 'created', old_mapping_id: '', old_mentor_id: '' });
      assigned += 1;
    }
  }
  if (inserts.length === 0) {
    outcomes.skipped += skipped;
    return;
  }

  const { data: run, error: runErr } = await supabase
    .from('mentor_import_runs')
    .insert({ created_by: adminId, file_name: source === 'import' ? 'Bulk import (legacy)' : 'Manual assignment', mode: 'update', summary: { source, assigned, reassigned, skipped } })
    .select('id')
    .single();
  if (runErr || !run) {
    outcomes.errors.push({ studentId: '', message: 'Could not start the assignment. Nothing was changed.' });
    return;
  }
  const { error } = await supabase.rpc('apply_mentor_import', { p_run_id: run.id, p_actor: adminId, p_ends: ends, p_inserts: inserts, p_pending: [] });
  if (error) {
    await supabase.from('mentor_import_runs').delete().eq('id', run.id);
    outcomes.errors.push({ studentId: '', message: error.message || 'Assignment failed. Nothing was changed.' });
    return;
  }
  outcomes.assigned += assigned;
  outcomes.reassigned += reassigned;
  outcomes.skipped += skipped;
}

async function assertValidMentor(env: Env, mentorId: string): Promise<{ ok: boolean; name?: string; message?: string }> {
  const supabase = getSupabase(env);
  const { data } = await supabase.from('profiles').select('id, name, display_name, role, status').eq('id', mentorId).maybeSingle();
  if (!data || data.role !== 'faculty' || data.status !== 'active') {
    return { ok: false, message: 'The selected mentor must be an active faculty account.' };
  }
  return { ok: true, name: (data.display_name as string) || (data.name as string) };
}

// 4. Assign or reassign one or more students to one mentor
mentorAdmin.post('/mappings/assign', zValidator('json', AssignMentorSchema), async (c) => {
  const admin = c.get('authUser');
  const body = c.req.valid('json');
  const check = await assertValidMentor(c.env, body.mentorId);
  if (!check.ok) {
    return errorResponse(c, 400, 'INVALID_MENTOR', check.message || 'Invalid mentor.');
  }
  const outcome: AssignOutcome = { assigned: 0, reassigned: 0, skipped: 0, errors: [] };
  await assignStudentsToMentor(c, admin.id, body.mentorId, body.studentIds, outcome, 'manual');

  await logAudit(
    c,
    admin.id,
    'MENTOR_MAPPING_ASSIGN',
    'mentor_mappings',
    body.mentorId,
    null,
    { mentorId: body.mentorId, mentorName: check.name, requested: body.studentIds.length, ...outcome },
    c.req.header('CF-Connecting-IP') || '',
    { targetLabel: `Mentor ${check.name || body.mentorId}`, dbResult: `${outcome.assigned} assigned, ${outcome.reassigned} reassigned, ${outcome.skipped} unchanged` }
  );

  return c.json({ success: outcome.errors.length === 0, ...outcome });
});

// 5. Remove an incorrect mapping (keeps history)
mentorAdmin.delete('/mappings/:studentId', async (c) => {
  const admin = c.get('authUser');
  const studentId = c.req.param('studentId');
  if (!/^[0-9a-f-]{36}$/i.test(studentId)) {
    return errorResponse(c, 400, 'INVALID_ID', 'Invalid student id.');
  }
  const supabase = getSupabase(c.env);
  const { data: current } = await supabase
    .from('mentor_mappings')
    .select('id, mentor_id, student_id')
    .eq('student_id', studentId)
    .eq('active', true)
    .eq('is_primary', true)
    .maybeSingle();
  if (!current) {
    return errorResponse(c, 404, 'NOT_FOUND', 'This student has no active mentor mapping.');
  }
  const { error } = await supabase
    .from('mentor_mappings')
    .update({ active: false, unassigned_at: new Date().toISOString(), unassigned_by: admin.id, note: 'Mapping removed by administrator' })
    .eq('id', current.id);
  if (error) {
    return errorResponse(c, 500, 'DB_ERROR', 'Could not remove the mapping.');
  }
  const names = await loadProfileNames(c.env, [studentId, current.mentor_id as string]);
  await logAudit(
    c,
    admin.id,
    'MENTOR_MAPPING_REMOVE',
    'mentor_mappings',
    current.id as string,
    { studentId, mentorId: current.mentor_id },
    { active: false },
    c.req.header('CF-Connecting-IP') || '',
    { targetLabel: `Remove ${names.get(studentId)?.name || studentId} from ${names.get(current.mentor_id as string)?.name || 'mentor'}` }
  );
  return c.json({ success: true });
});

// 6. Bulk import mentor-student mappings (CSV / Excel parsed in the browser)
mentorAdmin.post('/mappings/import', zValidator('json', MentorImportSchema), async (c) => {
  const admin = c.get('authUser');
  const body = c.req.valid('json');
  const supabase = getSupabase(c.env);

  const [students, faculty] = await Promise.all([loadEligibleStudents(c.env), loadMentorFaculty(c.env)]);
  const studentByReg = new Map<string, (typeof students)[number]>();
  for (const s of students) {
    const norm = (value: string | null | undefined) => (value || '').trim().toUpperCase().replace(/\s+/g, '');
    if (s.student_id) studentByReg.set(norm(s.student_id), s);
  }
  const normEmail = (value: string) => value.trim().toLowerCase();
  const mentorByEmail = new Map(faculty.filter((m) => m.email).map((m) => [normEmail(m.email as string), m]));
  const mentorByEmp = new Map(faculty.filter((m) => m.emp_id).map((m) => [(m.emp_id as string).trim().toUpperCase(), m]));

  const outcome: AssignOutcome = { assigned: 0, reassigned: 0, skipped: 0, errors: [] };
  const grouped = new Map<string, string[]>();
  const rejects: Array<{ row: number; studentId: string; message: string }> = [];

  body.rows.forEach((row, index) => {
    const rowNumber = index + 1;
    const reg = row.studentId.trim().toUpperCase().replace(/\s+/g, '');
    const student = studentByReg.get(reg);
    if (!student) {
      rejects.push({ row: rowNumber, studentId: row.studentId, message: 'Student registration ID not found in Y23/Y24/Y25 students.' });
      return;
    }
    const mentor =
      mentorByEmail.get(normEmail(row.mentorEmail)) ||
      (row.mentorEmpId ? mentorByEmp.get(row.mentorEmpId.trim().toUpperCase()) : undefined);
    if (!mentor) {
      rejects.push({ row: rowNumber, studentId: row.studentId, message: `No active faculty mentor with email ${row.mentorEmail}.` });
      return;
    }
    const list = grouped.get(mentor.id) || [];
    list.push(student.id);
    grouped.set(mentor.id, list);
  });

  for (const [mentorId, studentIds] of grouped) {
    await assignStudentsToMentor(c, admin.id, mentorId, [...new Set(studentIds)], outcome, 'import');
  }

  await logAudit(
    c,
    admin.id,
    'MENTOR_MAPPING_IMPORT',
    'mentor_mappings',
    'import',
    null,
    { rows: body.rows.length, ...outcome, rejected: rejects.length },
    c.req.header('CF-Connecting-IP') || '',
    { targetLabel: `Bulk import ${body.rows.length} rows`, dbResult: `${outcome.assigned} assigned, ${outcome.reassigned} reassigned` }
  );

  return c.json({ success: rejects.length === 0 && outcome.errors.length === 0, ...outcome, rejectedRows: rejects });
});

// 7. Export rows for existing active mappings
mentorAdmin.get('/mappings/export', async (c) => {
  const [students, mappings, mentors] = await Promise.all([
    loadEligibleStudents(c.env),
    loadActiveMappings(c.env),
    loadMentorFaculty(c.env)
  ]);
  const mentorById = new Map(mentors.map((m) => [m.id, m]));
  const active = new Map(mappings.map((m) => [m.student_id, m]));
  const rows = students
    .filter((s) => active.has(s.id))
    .map((s) => {
      const mapping = active.get(s.id)!;
      const mentor = mentorById.get(mapping.mentor_id);
      return {
        Student: s.name,
        'Registration ID': s.student_id || '',
        Batch: s.batch,
        Department: s.dept || '',
        Mentor: mentor ? mentor.display_name || mentor.name : '',
        'Mentor email': mentor?.email || '',
        'Assigned on': mapping.assigned_at ? String(mapping.assigned_at).slice(0, 10) : ''
      };
    });
  return c.json({ rows });
});

// Excel/CSV import: preview, apply, history and rollback (same primary-admin guard).
mentorAdmin.route('/mappings/import', mentorImport);

export default mentorAdmin;
