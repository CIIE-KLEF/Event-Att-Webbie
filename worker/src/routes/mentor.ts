import { Hono, type Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  buildParticipationAnalytics,
  buildReportRows,
  filterParticipationRecords,
  thisWeekRange,
  thisMonthRange,
  ReportKindSchema,
  type ParticipationFilters,
  type ParticipationRecord
} from '@cii/shared';
import { getSupabase } from '../services/db';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import { logAudit } from '../services/audit';
import { hasPermission } from '../services/permissions';
import { isActiveMentee, loadMentorDataset, type ParticipationDataset } from '../services/participation';
import type { Env } from '../config';

const mentor = new Hono<{ Bindings: Env }>();

// Read-only and limited to the signed-in faculty member's currently mapped
// mentees. The mentor id always comes from the session token, never from the
// request. Access needs mentor.dashboard.view; team event data also needs
// mentor.team_events.view. The frontend hides nothing the server would allow.
mentor.use('*', requireAuth, requireRole('faculty'));
mentor.use('*', async (c, next) => {
  if (!(await hasPermission(c.env, c.get('profile'), 'mentor.dashboard.view'))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have mentor dashboard access.');
  }
  await next();
});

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

async function requireTeamEvents(c: Context<{ Bindings: Env }>): Promise<Response | null> {
  if (await hasPermission(c.env, c.get('profile'), 'mentor.team_events.view')) return null;
  return errorResponse(c, 403, 'FORBIDDEN', 'You do not have access to team event participation.');
}

/** The only record fields a mentor sees: mentee, team, event, date and status. */
function toMentorRecord(r: ParticipationRecord, teamName: string) {
  return {
    requestId: r.requestId,
    studentId: r.studentId,
    studentName: r.studentName,
    registrationId: r.registrationId,
    batch: r.batch,
    mentorName: r.mentorName,
    teamName,
    eventKey: r.eventKey,
    eventName: r.eventName,
    eventCategory: r.eventCategory,
    eventStartDate: r.eventStartDate,
    eventEndDate: r.eventEndDate,
    status: r.status,
    bucket: r.bucket,
    verifiedAt: r.verifiedAt
  };
}

function teamOf(dataset: ParticipationDataset, studentId: string): string {
  return dataset.students.get(studentId)?.team_name || '';
}

// 1. My mentees dashboard data (summary, trends, roster, records, teams)
mentor.get('/dashboard', zValidator('query', FilterQuerySchema), async (c) => {
  const user = c.get('authUser');
  const query = c.req.valid('query');
  const { dataset, menteeIds } = await loadMentorDataset(c.env, user.id);
  const filters = toFilters(query);
  const filtered = filterParticipationRecords(dataset.records, filters);
  const analytics = buildParticipationAnalytics(filtered);
  const canTeamEvents = await hasPermission(c.env, c.get('profile'), 'mentor.team_events.view');

  const roster = menteeIds
    .map((id) => dataset.students.get(id)!)
    .filter(Boolean)
    .filter((s) => {
      if (filters.batch && filters.batch !== 'all' && s.batch !== filters.batch) return false;
      if (filters.studentId && s.id !== filters.studentId) return false;
      if (filters.search) {
        const term = filters.search.toLowerCase();
        const hay = [s.name, s.student_id, s.team_name, s.batch].join(' ').toLowerCase();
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
      teamName: s.team_name || '',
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
    team_name?: string | null;
    name: string;
    student_id: string | null;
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

  // Teams are built only from this mentor's own mentees. Other members of the
  // same team who are mapped to other mentors are never listed here.
  const teamMap = new Map<string, { teamName: string; members: Array<{ id: string; name: string; registrationId: string; batch: string }>; eventRows: ParticipationRecord[] }>();
  for (const s of allMentees) {
    const teamName = (s.team_name || '').trim() || 'No team assigned';
    const team = teamMap.get(teamName) || { teamName, members: [], eventRows: [] };
    team.members.push({ id: s.id, name: s.name, registrationId: s.student_id || '', batch: s.batch });
    team.eventRows.push(...filtered.filter((r) => r.studentId === s.id && r.bucket !== 'rejected'));
    teamMap.set(teamName, team);
  }
  const teams = [...teamMap.values()]
    .sort((a, b) => a.teamName.localeCompare(b.teamName))
    .map((team) => {
      const byEvent = new Map<string, ParticipationRecord[]>();
      for (const r of team.eventRows) {
        const list = byEvent.get(r.eventKey) || [];
        list.push(r);
        byEvent.set(r.eventKey, list);
      }
      return {
        teamName: team.teamName,
        members: team.members,
        participating: byEvent.size > 0,
        // Event details are included only when the mentor may see team events.
        events: canTeamEvents
          ? [...byEvent.values()]
              .map((rows) => ({
                eventKey: rows[0].eventKey,
                eventName: rows[0].eventName,
                eventStartDate: rows[0].eventStartDate,
                eventEndDate: rows[0].eventEndDate,
                participants: rows.map((r) => ({
                  studentId: r.studentId,
                  studentName: r.studentName,
                  registrationId: r.registrationId,
                  status: r.status,
                  bucket: r.bucket
                }))
              }))
              .sort((a, b) => b.eventStartDate.localeCompare(a.eventStartDate))
          : null
      };
    });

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
      byEvent: analytics.byEvent.map(({ venue: _venue, ...e }) => e),
      weeklyTrend: analytics.weeklyTrend,
      monthlyTrend: analytics.monthlyTrend
    },
    records: filtered.map((r) => toMentorRecord(r, teamOf(dataset, r.studentId))),
    teams,
    teamEventsVisible: canTeamEvents,
    options: {
      events: [...events.values()].sort((a, b) => b.start.localeCompare(a.start) || a.label.localeCompare(b.label)),
      categories: [...categories].sort()
    },
    roster: allMentees.map((s) => ({
      id: s.id,
      name: s.name,
      registrationId: s.student_id || '',
      batch: s.batch,
      teamName: (s.team_name || '').trim()
    }))
  });
});

// 2. Event participation for one event, only my mentees on a team I may see.
mentor.get('/events/:eventKey', async (c) => {
  const denied = await requireTeamEvents(c);
  if (denied) return denied;
  const user = c.get('authUser');
  const key = c.req.param('eventKey');
  const { dataset } = await loadMentorDataset(c.env, user.id);
  const records = dataset.records.filter((r) => r.eventKey === key);
  if (records.length === 0) {
    return errorResponse(c, 404, 'NOT_FOUND', 'This event is not in your mentees records.');
  }
  const participants = records.map((r) => ({
    ...toMentorRecord(r, teamOf(dataset, r.studentId)),
    studentId: r.studentId
  }));
  return c.json({
    event: {
      eventKey: key,
      eventName: records[0].eventName,
      eventCategory: records[0].eventCategory,
      startDate: records[0].eventStartDate,
      endDate: records[0].eventEndDate
    },
    participants
  });
});

// 3. One mentee's profile and participation history (no contact or medical data)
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
      .select('id, event_name, event_category, start_date, end_date, status, completed_at')
      .in('id', requestIds)
      .is('deleted_at', null);
    requests = data || [];
  }

  return c.json({
    student: {
      id: student.id,
      name: student.name,
      registrationId: student.student_id || '',
      batch: student.batch,
      teamName: student.team_name || ''
    },
    summary: analytics.summary,
    records: records.map((r) => toMentorRecord(r, teamOf(dataset, r.studentId))),
    requests
  });
});

// 4. Reports limited to my mentees. Department and venue are not included.
const ReportQuerySchema = FilterQuerySchema.extend({
  kind: ReportKindSchema.default('complete')
});

mentor.get('/report', zValidator('query', ReportQuerySchema), async (c) => {
  const user = c.get('authUser');
  const q = c.req.valid('query');
  const { dataset } = await loadMentorDataset(c.env, user.id);
  const filtered = filterParticipationRecords(dataset.records, toFilters(q));
  const rows = buildReportRows(filtered, q.kind).map((row) => {
    const { Department: _dept, Venue: _venue, ...safe } = row as Record<string, unknown>;
    return safe;
  });
  c.executionCtx.waitUntil(
    logAudit(c, user.id, 'MENTOR_REPORT_DOWNLOAD', 'reports', q.kind, null, { rows: rows.length, kind: q.kind })
  );
  return c.json({ rows, kind: q.kind });
});

export default mentor;
