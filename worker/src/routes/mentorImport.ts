import { Hono, type Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  FAILED_STATUSES,
  planMentorImport,
  type EligibleBatch,
  type ImportPlan,
  type PlanInput
} from '@cii/shared';
import { getSupabase } from '../services/db';
import { errorResponse } from '../utils/response';
import { logAudit } from '../services/audit';
import { loadActiveMappings, loadEligibleStudents, loadMentorFaculty } from '../services/participation';
import type { Env } from '../config';

// Excel/CSV mentor-mapping import. Mounted under /api/admin/mentor/mappings/import,
// behind the primary-administrator guard in mentorAdmin. The browser parses the
// file; the Worker re-runs the same planner, so the preview and the apply agree.

const RowSchema = z.object({
  row: z.number().int().min(1).max(1_000_000),
  studentId: z.string().max(60),
  studentName: z.string().max(200).optional(),
  batch: z.string().max(20).optional(),
  section: z.string().max(40).optional(),
  team: z.string().max(120).optional(),
  mentorName: z.string().max(200).optional(),
  mentorEmail: z.string().max(200).optional(),
  mentorEmpId: z.string().max(60).optional()
});

const BaseBody = z.object({
  fileName: z.string().max(200).optional(),
  mode: z.enum(['add', 'update', 'replace']),
  replaceBatches: z.array(z.enum(['Y23', 'Y24', 'Y25'])).max(3).default([]),
  rows: z.array(RowSchema).min(1, 'The file has no rows.').max(5000, 'Import at most 5,000 rows at a time.')
});
const replaceNeedsBatch = (b: { mode: string; replaceBatches: string[] }) => b.mode !== 'replace' || b.replaceBatches.length > 0;
const PlanBody = BaseBody.refine(replaceNeedsBatch, { message: 'Choose at least one batch to replace.' });
const ApplyBody = BaseBody.extend({
  confirm: z.literal(true, { errorMap: () => ({ message: 'Confirm the import first.' }) }),
  // One key per import attempt. A retry after a timeout reuses it and gets the stored result.
  clientKey: z.string().min(8).max(80).optional()
}).refine(replaceNeedsBatch, { message: 'Choose at least one batch to replace.' });

const mentorImport = new Hono<{ Bindings: Env }>();

// Stored result of an earlier apply with the same client key, or null.
async function findRun(supabase: ReturnType<typeof getSupabase>, clientKey: string) {
  const { data } = await supabase.from('mentor_import_runs').select('id, summary, failed_rows').eq('client_key', clientKey).maybeSingle();
  if (!data) return null;
  return { runId: data.id as string, summary: data.summary, applied: null, failedRows: data.failed_rows ?? [] };
}

async function buildPlan(env: Env, body: z.infer<typeof BaseBody>): Promise<ImportPlan> {
  const [students, faculty, mappings] = await Promise.all([
    loadEligibleStudents(env),
    loadMentorFaculty(env),
    loadActiveMappings(env)
  ]);
  const studentById = new Map(students.map((s) => [s.id, s]));
  const input: PlanInput = {
    rows: body.rows,
    mode: body.mode,
    replaceBatches: body.replaceBatches as EligibleBatch[],
    students: students.map((s) => ({ id: s.id, name: s.name, registrationId: s.student_id || '', batch: s.batch })),
    mentors: faculty
      .filter((m) => m.status === 'active')
      .map((m) => ({ id: m.id, name: m.display_name || m.name, email: m.email, empId: m.emp_id })),
    mappings: mappings.map((m) => {
      const s = studentById.get(m.student_id);
      return {
        id: m.id,
        studentId: m.student_id,
        mentorId: m.mentor_id,
        batch: s?.batch ?? null,
        registrationId: s?.student_id || ''
      };
    })
  };
  return planMentorImport(input);
}

// Preview: nothing is written.
mentorImport.post('/plan', zValidator('json', PlanBody), async (c) => {
  const body = c.req.valid('json');
  const plan = await buildPlan(c.env, body);
  return c.json({
    summary: plan.summary,
    rows: plan.rows,
    writes: {
      creates: plan.writes.creates.length,
      reassigns: plan.writes.reassigns.length,
      removals: plan.writes.removals.length,
      pending: plan.writes.pending.length
    }
  });
});

// Apply: re-plans on the server, then writes the whole run in one transaction.
mentorImport.post('/apply', zValidator('json', ApplyBody), async (c) => {
  const admin = c.get('authUser');
  const body = c.req.valid('json');
  const supabase = getSupabase(c.env);
  const earlier = body.clientKey ? await findRun(supabase, body.clientKey) : null;
  if (earlier) return c.json({ ...earlier, replayed: true });
  const plan = await buildPlan(c.env, body);

  const failedRows = plan.rows
    .filter((r) => FAILED_STATUSES.includes(r.status))
    .map((r) => ({ row: r.row, registrationId: r.registrationId, studentName: r.studentName, status: r.status, message: r.message }));

  const { data: run, error: runErr } = await supabase
    .from('mentor_import_runs')
    .insert({
      created_by: admin.id,
      file_name: body.fileName || null,
      mode: body.mode,
      replace_batches: body.replaceBatches,
      summary: plan.summary,
      failed_rows: failedRows,
      client_key: body.clientKey ?? null
    })
    .select('id')
    .single();
  if (runErr?.code === '23505' && body.clientKey) {
    // Two requests with the same key raced; the loser returns the winner's run.
    const raced = await findRun(supabase, body.clientKey);
    if (raced) return c.json({ ...raced, replayed: true });
  }
  if (runErr || !run) {
    return errorResponse(c, 500, 'DB_ERROR', 'Could not start the import. Nothing was changed.');
  }
  const runId = run.id as string;

  const ends = [
    ...plan.writes.reassigns.map((r) => ({ mapping_id: r.oldMappingId, student_id: r.studentId, mentor_id: r.oldMentorId, action: 'reassigned' })),
    ...plan.writes.removals.map((r) => ({ mapping_id: r.mappingId, student_id: r.studentId, mentor_id: r.mentorId, action: 'removed' }))
  ];
  const inserts = [
    ...plan.writes.creates.map((r) => ({ student_id: r.studentId, mentor_id: r.mentorId, action: 'created', old_mapping_id: '', old_mentor_id: '' })),
    ...plan.writes.reassigns.map((r) => ({ student_id: r.studentId, mentor_id: r.mentorId, action: 'reassigned', old_mapping_id: r.oldMappingId, old_mentor_id: r.oldMentorId }))
  ];
  const pending = plan.writes.pending.map((p) => ({ registration_id: p.registrationId, mentor_id: p.mentorId, batch: p.batch, student_name: p.studentName }));

  const { data: applied, error: applyErr } = await supabase.rpc('apply_mentor_import', {
    p_run_id: runId,
    p_actor: admin.id,
    p_ends: ends,
    p_inserts: inserts,
    p_pending: pending
  });
  if (applyErr) {
    // The transaction rolled back, so the run row is the only leftover. Remove it.
    await supabase.from('mentor_import_runs').delete().eq('id', runId);
    const conflict = /changed after the preview/i.test(applyErr.message || '');
    return errorResponse(
      c,
      conflict ? 409 : 500,
      conflict ? 'PREVIEW_STALE' : 'IMPORT_FAILED',
      conflict ? applyErr.message : 'The import could not be applied. Nothing was changed. Try again.'
    );
  }

  await logAudit(
    c as Context<{ Bindings: Env }>,
    admin.id,
    'MENTOR_IMPORT_APPLY',
    'mentor_import_runs',
    runId,
    null,
    { mode: body.mode, replaceBatches: body.replaceBatches, summary: plan.summary, applied },
    c.req.header('CF-Connecting-IP') || '',
    { targetLabel: `Mentor import ${body.fileName || ''}`.trim(), dbResult: `${(applied as Record<string, number>)?.created ?? 0} created, ${(applied as Record<string, number>)?.reassigned ?? 0} reassigned` }
  );

  return c.json({ runId, summary: plan.summary, applied, failedRows });
});

// History
mentorImport.get('/runs', async (c) => {
  const { data, error } = await getSupabase(c.env)
    .from('mentor_import_runs')
    .select('id, created_at, file_name, mode, replace_batches, summary, rolled_back_at')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not load import history.');
  return c.json({ runs: data || [] });
});

mentorImport.get('/runs/:id', async (c) => {
  const id = c.req.param('id');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return errorResponse(c, 400, 'INVALID_ID', 'Invalid import id.');
  const supabase = getSupabase(c.env);
  const { data: run } = await supabase
    .from('mentor_import_runs')
    .select('id, created_at, file_name, mode, replace_batches, summary, failed_rows, rolled_back_at')
    .eq('id', id)
    .maybeSingle();
  if (!run) return errorResponse(c, 404, 'NOT_FOUND', 'Import not found.');
  const { count } = await supabase
    .from('mentor_import_changes')
    .select('id', { count: 'exact', head: true })
    .eq('run_id', id)
    .eq('rolled_back', false);
  return c.json({ run, changesInPlace: count ?? 0 });
});

// Rollback: reverts only changes that are still in place. Primary administrator only (mentorAdmin guard).
mentorImport.post('/runs/:id/rollback', async (c) => {
  const admin = c.get('authUser');
  const id = c.req.param('id');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return errorResponse(c, 400, 'INVALID_ID', 'Invalid import id.');
  const { data, error } = await getSupabase(c.env).rpc('rollback_mentor_import', { p_run_id: id, p_actor: admin.id });
  if (error) {
    const already = /already rolled back/i.test(error.message || '');
    return errorResponse(c, already ? 409 : 500, already ? 'ALREADY_ROLLED_BACK' : 'ROLLBACK_FAILED', already ? 'This import was already rolled back.' : 'Rollback failed. Nothing was changed.');
  }
  await logAudit(
    c as Context<{ Bindings: Env }>,
    admin.id,
    'MENTOR_IMPORT_ROLLBACK',
    'mentor_import_runs',
    id,
    null,
    data,
    c.req.header('CF-Connecting-IP') || '',
    { targetLabel: `Rollback mentor import ${id.slice(0, 8)}`, dbResult: `${(data as Record<string, number>)?.restored ?? 0} restored, ${(data as Record<string, number>)?.skipped ?? 0} skipped` }
  );
  return c.json({ success: true, result: data });
});

export default mentorImport;
