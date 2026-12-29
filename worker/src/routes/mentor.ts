import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  buildParticipationAnalytics,
  buildReportRows,
  filterParticipationRecords,
  thisWeekRange,
  thisMonthRange,
  ReportKindSchema,
  type ParticipationFilters
} from '@cii/shared';
import { getSupabase } from '../services/db';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import { logAudit } from '../services/audit';
import {
  isActiveMentee,
  loadMentorDataset,
  loadProfileNames
} from '../services/participation';
import type { Env } from '../config';

const mentor = new Hono<{ Bindings: Env }>();

// Every route here is read-only and limited to the signed-in faculty member's
// currently mapped mentees. The mentor id always comes from the session token,
// never from the request.
mentor.use('*', requireAuth, requireRole('faculty'));

const FilterQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  batch: z.enum(['all', 'Y23', 'Y24', 'Y25']).optional(),
  studentId: z.string().uuid().optional(),
  eventKey: z.string().max(400).optional(),
  category: z.string().max(100).optional(),
  search: z.string().max(100).optional()
});

function toFilters(q: z.infer<typeof FilterQuerySchema>): ParticipationFilters {
  return {
    from: q.from || null,
    to: q.to || null,
    batch: q.batch || 'all',
    studentId: q.studentId || null,
    eventKey: q.eventKey || null,
    category: q.category || null,
    search: q.search || null
  };
}

// 1. My mentees dashboard data (summary, trends, roster, records)
mentor.get('/dashboard', zValidator('query', FilterQuerySchema), async (c) => {
  const user = c.get('authUser');
  const query = c.req.valid('query');
  const { dataset, menteeIds } = await loadMentorDataset(c.env, user.id);
  const filters = toFilters(query);
  const filtered = filterParticipationRecords(dataset.records, filters);
  const analytics = buildParticipationAnalytics(filtered);

  const roster = menteeIds
    .map((id) => dataset.students.get(id)!)
    .filter(Boolean)
    .filter((s) => {
      if (filters.batch && filters.batch !== 'all' && s.batch !== filters.batch) return false;
      if (filters.studentId && s.id !== filters.studentId) return false;
      if (filters.search) {
        const term = filters.search.toLowerCase();
        const hay = [s.name, s.student_id, s.dept, s.team_name, s.batch].join(' ').toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });

  const mentees = roster.map((s) => {
    const rows = filtered.filter((r) => r.studentId === s.id);
    const valid = rows.filter((r) => r.bucket !== 'rejected');
    return {
      id: s.id,
      name: s.name,
      registrationId: s.student_id || '',
      batch: s.batch,
      dept: s.dept || '',
      teamName: s.team_name || '',
      email: s.email || '',
      status: s.status || '',
      participations: valid.length,
      events: new Set(valid.map((r) => r.eventKey)).size,
      pending: rows.filter((r) => r.bucket === 'pending').length,
      approved: rows.filter((r) => r.bucket === 'approved').length,
      verified: rows.filter((r) => r.bucket === 'verified').length,
      rejected: rows.filter((r) => r.bucket === 'rejected').length,
      lastParticipation: valid[0]?.eventStartDate || null
    };
  });

  // Batch distribution of all assigned mentees (ignores date filters).
  const allMentees = menteeIds.map((id) => dataset.students.get(id)).filter(Boolean) as Array<{
    id: string;
    batch: string;
  }>;
  const batchCounts: Record<string, number> = { Y23: 0, Y24: 0, Y25: 0, all: allMentees.length };
  for (const s of allMentees) batchCounts[s.batch] = (batchCounts[s.batch] || 0) + 1;

  // This week / this month participation (IST) from all assigned mentees.
  const week = thisWeekRange();
  const month = thisMonthRange();
  const validRecords = dataset.records.filter((r) => r.bucket !== 'rejected');
  const weeklyCount = validRecords.filter((r) => r.eventStartDate >= week.from && r.eventStartDate <= week.to).length;
  const monthlyCount = validRecords.filter((r) => r.eventStartDate >= month.from && r.eventStartDate <= month.to).length;

  const events = new Map<string, { key: string; label: string; start: string }>();
  const categories = new Set<string>();
  for (const r of dataset.records) {
    if (!events.has(r.eventKey)) {
      events.set(r.eventKey, {
        key: r.eventKey,
        label: `${r.eventName} (${r.eventStartDate}${r.eventEndDate && r.eventEndDate !== r.eventStartDate ? ` – ${r.eventEndDate}` : ''})`,
        start: r.eventStartDate
      });
    }
    if (r.eventCategory) categories.add(r.eventCategory);
  }

  const participatingMentees = new Set(validRecords.map((r) => r.studentId)).size;
  const verifiedMentees = new Set(dataset.records.filter((r) => r.bucket === 'verified').map((r) => r.studentId)).size;

  return c.json({
    mentor: { id: user.id, name: c.get('profile').display_name || c.get('profile').name || 'Mentor' },
    summary: {
      ...analytics.summary,
      totalMentees: allMentees.length,
      batchCounts,
      participatingMentees,
      verifiedMentees,
      thisWeek: weeklyCount,
      thisMonth: monthlyCount
    },
    mentees,
    analytics: {
      byBatch: analytics.byBatch,
      byEvent: analytics.byEvent,
      weeklyTrend: analytics.weeklyTrend,
      monthlyTrend: analytics.monthlyTrend
    },
    records: filtered,
    options: {
      events: [...events.values()].sort((a, b) => b.start.localeCompare(a.start) || a.label.localeCompare(b.label)),
      categories: [...categories].sort()
    },
    roster: allMentees.map((s) => {
      const full = dataset.students.get(s.id)!;
      return {
        id: full.id,
        name: full.name,
        registrationId: full.student_id || '',
        batch: full.batch,
        dept: full.dept || '',
        teamName: full.team_name || ''
      };
    })
  });
});

// 2. Detailed event information for one event, only for my mentees
mentor.get('/events/:eventKey', async (c) => {
  const user = c.get('authUser');
  const key = c.req.param('eventKey');
  const { dataset, menteeIds } = await loadMentorDataset(c.env, user.id);
  const records = dataset.records.filter((r) => r.eventKey === key);
  if (records.length === 0) {
    return errorResponse(c, 404, 'NOT_FOUND', 'This event is not in your mentees records.');
  }

  const supabase = getSupabase(c.env);
  const requestIds = [...new Set(records.flatMap((r) => r.requestIds))];

  const { data: requestRows } = await supabase
    .from('event_requests')
    .select('id, student_id, event_name, event_category, start_date, end_date, venue, purpose, details, status, created_at, updated_at, completed_at, deleted_at')
    .in('id', requestIds)
    .is('deleted_at', null);

  // Double check: only active mentees can appear.
  const allowed = new Set(menteeIds);
  const safeRows = (requestRows || []).filter((row) => allowed.has(row.student_id as string));

  const { data: approvalRows } = await supabase
    .from('approvals')
    .select('request_id, approver_id, approver_key, decision, public_response, decided_at')
    .eq('request_type', 'event')
    .in('request_id', requestIds);
  const approverIds = [...new Set((approvalRows || []).map((a) => a.approver_id as string))];
  const approverNames = await loadProfileNames(c.env, approverIds);

  const { data: docRows } = await supabase
    .from('documents')
    .select('id, request_id, owner_id, original_filename, mime, size_bytes, uploaded_at, category')
    .eq('request_type', 'event')
    .eq('category', 'event_proof')
    .is('deleted_at', null)
    .in('request_id', requestIds);

  // One participant per mentee for this event. Repeat requests from the same
  // student are merged into that one participant row (no duplicate listing).
  const rowById = new Map(safeRows.map((row) => [row.id as string, row]));
  const participants = records
    .map((record) => {
      const student = dataset.students.get(record.studentId);
      if (!student) return null;
      const recordRows = record.requestIds.map((id) => rowById.get(id)).filter(Boolean) as typeof safeRows;
      if (recordRows.length === 0) return null;
      const primaryRow =
        rowById.get(record.requestId) || recordRows.find((row) => row.status === record.status) || recordRows[0];
      const requestIdsForStudent = recordRows.map((row) => row.id as string);

      const approvals = (approvalRows || [])
        .filter((a) => requestIdsForStudent.includes(a.request_id as string))
        .map((a) => {
          const approver = approverNames.get(a.approver_id as string);
          return {
            approverName: approver?.display_name || approver?.name || 'Approver',
            approverKey: a.approver_key || null,
            decision: a.decision,
            publicResponse: (a.public_response as string | null) || null,
            decidedAt: a.decided_at
          };
        })
        .sort((a, b) => String(a.decidedAt).localeCompare(String(b.decidedAt)));
      const documents = (docRows || [])
        .filter((d) => requestIdsForStudent.includes(d.request_id as string))
        .map((d) => ({
          id: d.id,
          fileName: d.original_filename || 'event-proof',
          mime: d.mime,
          sizeBytes: d.size_bytes,
          uploadedAt: d.uploaded_at,
          category: d.category
        }));
      return {
        requestId: primaryRow.id,
        requestIds: requestIdsForStudent,
        studentId: student.id,
        studentName: student.name,
        registrationId: student.student_id || '',
        batch: student.batch,
        section: '',
        department: student.dept || '',
        teamName: student.team_name || '',
        eventName: primaryRow.event_name,
        eventCategory: primaryRow.event_category || 'Uncategorized',
        startDate: primaryRow.start_date,
        endDate: primaryRow.end_date,
        venue: primaryRow.venue || '',
        purpose: primaryRow.purpose || '',
        details: primaryRow.details || '',
        status: record.status,
        bucket: record.bucket,
        submittedAt: primaryRow.created_at,
        verifiedAt: record.verifiedAt,
        approvals,
        documents
      };
    })
    .filter(Boolean);

  const first = participants[0];
  return c.json({
    event: {
      eventKey: key,
      eventName: records[0].eventName,
      eventCategory: records[0].eventCategory,
      startDate: records[0].eventStartDate,
      endDate: records[0].eventEndDate,
      venue: records[0].venue
    },
    participants,
    // For convenience only; each participant carries its own request details.
    commonDetails: first ? { purpose: first.purpose, details: first.details } : null
  });
});

// 3. One mentee's profile and participation history
mentor.get('/students/:studentId', async (c) => {
  const user = c.get('authUser');
  const studentId = c.req.param('studentId');
  if (!/^[0-9a-f-]{36}$/i.test(studentId)) {
    return errorResponse(c, 400, 'INVALID_ID', 'Invalid student id.');
  }
  // Active mapping check: a reassigned student is refused at once.
  if (!(await isActiveMentee(c.env, user.id, studentId))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'This student is not currently assigned to you.');
  }

  const { dataset } = await loadMentorDataset(c.env, user.id);
  const student = dataset.students.get(studentId);
  if (!student) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Student not found.');
  }
  const records = dataset.records.filter((r) => r.studentId === studentId);
  const analytics = buildParticipationAnalytics(records);

  const supabase = getSupabase(c.env);
  const requestIds = [...new Set(records.flatMap((r) => r.requestIds))];
  let requests: Array<Record<string, unknown>> = [];
  if (requestIds.length) {
    const { data } = await supabase
      .from('event_requests')
      .select('id, event_name, event_category, start_date, end_date, venue, purpose, details, status, created_at, completed_at, updated_at')
      .in('id', requestIds)
      .is('deleted_at', null);
    const { data: docs } = await supabase
      .from('documents')
      .select('id, request_id')
      .in('request_id', requestIds)
      .eq('request_type', 'event')
      .is('deleted_at', null);
    const counts = new Map<string, number>();
    for (const d of docs || []) counts.set(d.request_id as string, (counts.get(d.request_id as string) || 0) + 1);
    requests = (data || []).map((r) => ({ ...r, proof_count: counts.get(r.id as string) || 0 }));
  }

  // Limited student fields only. No phone, no MFA fields, no medical data.
  return c.json({
    student: {
      id: student.id,
      name: student.name,
      registrationId: student.student_id || '',
      batch: student.batch,
      section: '',
      department: student.dept || '',
      teamName: student.team_name || '',
      email: student.email || '',
      status: student.status || ''
    },
    summary: analytics.summary,
    records,
    requests
  });
});

// 4. Reports limited to my mentees
const ReportQuerySchema = FilterQuerySchema.extend({
  kind: ReportKindSchema.default('complete')
});

mentor.get('/report', zValidator('query', ReportQuerySchema), async (c) => {
  const user = c.get('authUser');
  const q = c.req.valid('query');
  const { dataset } = await loadMentorDataset(c.env, user.id);
  const filtered = filterParticipationRecords(dataset.records, toFilters(q));
  const rows = buildReportRows(filtered, q.kind);
  c.executionCtx.waitUntil(
    logAudit(c, user.id, 'MENTOR_REPORT_DOWNLOAD', 'reports', q.kind, null, { rows: rows.length, kind: q.kind })
  );
  return c.json({ rows, kind: q.kind });
});

export default mentor;
