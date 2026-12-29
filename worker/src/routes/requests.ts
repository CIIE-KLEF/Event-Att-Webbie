import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { CreateEventRequestSchema, PaginationQuerySchema } from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { getResolvedSteps } from '../services/approvals';
import { hasPermission } from '../services/permissions';
import { errorResponse, mapSupabaseError } from '../utils/response';
import { notifyMentor } from '../services/participation';
import type { Env } from '../config';

const requests = new Hono<{ Bindings: Env }>();

const ZERO = '00000000-0000-0000-0000-000000000000';

// Helper for checking and recording idempotency keys (24-hour validity)
async function checkIdempotency(
  env: Env,
  key: string
): Promise<{ exists: boolean; responseBody?: unknown; statusCode?: number }> {
  const supabase = getSupabase(env);
  const { data } = await supabase
    .from('idempotency_keys')
    .select('response_body, status_code')
    .eq('key', key)
    .single();

  if (data) {
    return { exists: true, responseBody: data.response_body, statusCode: data.status_code };
  }
  return { exists: false };
}

async function recordIdempotency(
  env: Env,
  key: string,
  actorId: string,
  responseBody: unknown,
  statusCode: number
): Promise<void> {
  const supabase = getSupabase(env);
  await supabase.from('idempotency_keys').insert({
    key,
    actor_id: actorId,
    response_body: responseBody,
    status_code: statusCode
  });
}

// 1. Dashboard Stats (event permission requests only).
requests.get('/stats', requireAuth, async (c) => {
  const user = c.get('authUser');
  const profile = c.get('profile');
  if (profile.role === 'faculty' && !(await hasPermission(c.env, profile, 'events.review'))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to review event requests.');
  }
  const supabase = getSupabase(c.env);

  let eventQuery = supabase.from('event_requests').select('id, status', { count: 'exact' }).is('deleted_at', null);
  let recentEvents = supabase
    .from('event_requests')
    .select('id, event_name, status, updated_at')
    .is('deleted_at', null)
    .order('updated_at', { ascending: false })
    .limit(5);

  let holdsEventStep = true;

  if (profile.role === 'student') {
    eventQuery = eventQuery.eq('student_id', user.id);
    recentEvents = recentEvents.eq('student_id', user.id);
  } else if (profile.role === 'faculty') {
    const eventSteps = await getResolvedSteps(c.env, 'event');
    holdsEventStep = eventSteps.some((s) => s.faculty_id === user.id);
    if (!holdsEventStep) {
      // Non-approver faculty see only their assigned students.
      const { data: mine } = await supabase.from('profiles').select('id').eq('role', 'student').eq('counsellor_id', user.id);
      const myIds = (mine || []).map((r) => r.id);
      eventQuery = myIds.length ? eventQuery.in('student_id', myIds) : eventQuery.eq('id', ZERO);
      recentEvents = myIds.length ? recentEvents.in('student_id', myIds) : recentEvents.eq('id', ZERO);
    }
  }

  const [eventRes, eventsRecent] = await Promise.all([eventQuery, recentEvents]);
  const allRequests = eventRes.data || [];

  const pendingCount = allRequests.filter((r) => r.status === 'Pending' || r.status === 'Partially Approved').length;
  const approvedCount = allRequests.filter((r) => r.status === 'Approved' || r.status === 'Proof Pending').length;
  const rejectedCount = allRequests.filter((r) => r.status === 'Rejected').length;
  const completedCount = allRequests.filter((r) => r.status === 'Completed').length;

  // Pending requests this faculty member can still decide.
  let awaitingMyDecision = 0;
  if (profile.role === 'faculty') {
    const { data: decided } = await supabase.from('approvals').select('request_id').eq('approver_id', user.id);
    const done = new Set((decided || []).map((a) => a.request_id));
    awaitingMyDecision = allRequests.filter(
      (r) => (r.status === 'Pending' || r.status === 'Partially Approved') && holdsEventStep && !done.has(r.id)
    ).length;
  }

  const recentActivity = (eventsRecent.data || []).map((r) => ({
    id: r.id,
    type: 'event' as const,
    title: r.event_name,
    status: r.status,
    updatedAt: r.updated_at
  }));

  return c.json({
    pendingCount,
    approvedCount,
    rejectedCount,
    completedCount,
    awaitingMyDecision,
    recentActivity
  });
});

// 2. List Event Requests (cursor pagination, status filter, search)
requests.get('/', requireAuth, zValidator('query', PaginationQuerySchema), async (c) => {
  const user = c.get('authUser');
  const profile = c.get('profile');
  if (profile.role === 'faculty' && !(await hasPermission(c.env, profile, 'events.review'))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to review event requests.');
  }
  const { limit, cursor, status, search } = c.req.valid('query');
  const supabase = getSupabase(c.env);

  let eQuery = supabase
    .from('event_requests')
    .select('*, profiles!student_id(name, dept, student_id, year, phone)')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (profile.role === 'student') {
    eQuery = eQuery.eq('student_id', user.id);
  } else if (profile.role === 'faculty') {
    const eventSteps = await getResolvedSteps(c.env, 'event');
    const holdsEventStep = eventSteps.some((s) => s.faculty_id === user.id);
    if (!holdsEventStep) {
      const { data: assigned } = await supabase
        .from('profiles')
        .select('id')
        .eq('role', 'student')
        .eq('counsellor_id', user.id);
      const ids = (assigned || []).map((row) => row.id);
      eQuery = ids.length ? eQuery.in('student_id', ids) : eQuery.eq('id', ZERO);
    }
  }

  if (status) eQuery = eQuery.eq('status', status);
  if (search) eQuery = eQuery.ilike('event_name', `%${search}%`);
  if (cursor) eQuery = eQuery.lt('created_at', cursor);

  const { data: eRes, error } = await eQuery;
  if (error) {
    return errorResponse(c, 500, 'DB_ERROR', 'Could not load requests.');
  }

  const items = (eRes || []).map((r) => ({
    ...r,
    request_type: 'event' as const,
    student_name: r.profiles?.name,
    student_dept: r.profiles?.dept,
    approvals: [] as Array<Record<string, unknown>>
  }));

  if (items.length > 0) {
    const { data: approvalsData } = await supabase
      .from('approvals')
      .select('*')
      .eq('request_type', 'event')
      .in('request_id', items.map((i) => i.id));

    for (const item of items) {
      item.approvals = (approvalsData || [])
        .filter((a) => a.request_id === item.id)
        .map((a) => ({
          ...a,
          // An internal comment is only sent to its author.
          comment: a.approver_id === user.id ? a.comment : null
        }));
    }
  }

  const nextCursor = items.length === limit ? items[items.length - 1].created_at : null;
  return c.json({ data: items, nextCursor, hasMore: !!nextCursor });
});

// 3. Create Event Request (Student only, with Idempotency Key)
requests.post(
  '/event',
  requireAuth,
  requireRole('student'),
  rateLimit({ max: 15, windowSeconds: 60 }),
  zValidator('json', CreateEventRequestSchema),
  async (c) => {
    const user = c.get('authUser');
    const profile = c.get('profile');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    const idemp = await checkIdempotency(c.env, body.idempotencyKey);
    if (idemp.exists) {
      return c.json(idemp.responseBody, idemp.statusCode as 200);
    }

    const { data, error } = await supabase
      .from('event_requests')
      .insert({
        student_id: user.id,
        event_name: body.eventName,
        event_category: body.eventCategory || null,
        start_date: body.startDate,
        end_date: body.endDate,
        venue: body.venue,
        purpose: body.purpose,
        details: body.details,
        requester_name: body.requesterName,
        requester_id: body.requesterId,
        requester_phone: body.requesterPhone,
        requester_year: body.requesterYear,
        team_name: body.teamName,
        team_leader_name: body.teamLeaderName,
        team_leader_id: body.teamLeaderId,
        team_leader_phone: body.teamLeaderPhone,
        team_leader_year: body.teamLeaderYear,
        members: body.members,
        status: 'Pending',
        version: 1
      })
      .select()
      .single();

    if (error) {
      const err = mapSupabaseError(error);
      return errorResponse(c, err.status, err.code, err.message);
    }

    await logAudit(c, user.id, 'CREATE_EVENT_REQUEST', 'event_requests', data.id, null, data, c.req.header('CF-Connecting-IP') || '');

    // Tell the student's active mentor about the new request (deduplicated).
    c.executionCtx.waitUntil(
      notifyMentor(c.env, user.id, 'request_submitted', {
        requestId: data.id as string,
        studentName: profile.name,
        eventName: body.eventName,
        eventId: data.id as string
      }).catch((err) => console.error('[mentor-notify] submit failed', err))
    );

    const response = { success: true, request: data };
    await recordIdempotency(c.env, body.idempotencyKey, user.id, response, 201);
    return c.json(response, 201);
  }
);

// 4. Get Event Request Detail by ID (approvals timeline, documents, counsellor)
requests.get('/:type/:id', requireAuth, async (c) => {
  const user = c.get('authUser');
  const profile = c.get('profile');
  const type = c.req.param('type');
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  if (type !== 'event') {
    return errorResponse(c, 400, 'INVALID_TYPE', 'Only event permission requests are supported.');
  }

  if (profile.role === 'faculty' && !(await hasPermission(c.env, profile, 'events.review'))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to review event requests.');
  }

  const { data: requestRecord, error: reqErr } = await supabase
    .from('event_requests')
    .select('*, profiles!student_id(name, dept, student_id, year, phone, email, display_name, counsellor_id)')
    .eq('id', id)
    .is('deleted_at', null)
    .single();

  if (reqErr || !requestRecord) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Request not found.');
  }

  if (profile.role === 'student' && requestRecord.student_id !== user.id) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You can only view your own requests.');
  }

  if (profile.role === 'faculty') {
    const eventSteps = await getResolvedSteps(c.env, 'event');
    const holdsEventStep = eventSteps.some((s) => s.faculty_id === user.id);
    const ownerCounsellor = (requestRecord.profiles as { counsellor_id?: string | null } | null)?.counsellor_id;
    if (!holdsEventStep && ownerCounsellor !== user.id) {
      return errorResponse(c, 403, 'FORBIDDEN', 'This request is not for one of your assigned students.');
    }
  }

  const { data: approvalsData } = await supabase
    .from('approvals')
    .select('*, profiles!approver_id(name)')
    .eq('request_type', 'event')
    .eq('request_id', id)
    .order('decided_at', { ascending: true });

  const approvals = (approvalsData || []).map((a) => ({
    ...a,
    approver_name: a.profiles?.name,
    comment: a.approver_id === user.id ? a.comment : null
  }));

  const { data: docsData } = await supabase
    .from('documents')
    .select('*')
    .eq('request_type', 'event')
    .eq('request_id', id)
    .is('deleted_at', null);

  // Approver names and call signs that students see on the timeline.
  const approvers = await getResolvedSteps(c.env, 'event');

  // The counsellor assigned to this student.
  let counsellor: {
    id: string;
    name: string;
    call_sign: string;
    designation: string | null;
    dept: string | null;
    email: string | null;
  } | null = null;
  const studentProfile = requestRecord.profiles as { counsellor_id?: string | null } | null;
  if (studentProfile?.counsellor_id) {
    const { data: counsellorRow } = await supabase
      .from('profiles')
      .select('id, name, display_name, designation, dept, email')
      .eq('id', studentProfile.counsellor_id)
      .single();
    if (counsellorRow) {
      counsellor = {
        id: counsellorRow.id,
        name: counsellorRow.name,
        call_sign: counsellorRow.display_name || counsellorRow.name,
        designation: counsellorRow.designation,
        dept: counsellorRow.dept,
        email: counsellorRow.email
      };
    }
  }

  return c.json({
    request: {
      ...requestRecord,
      request_type: 'event',
      student_name: requestRecord.profiles?.name,
      student_dept: requestRecord.profiles?.dept,
      approvals,
      documents: docsData || []
    },
    approvers,
    counsellor
  });
});

// 5. Withdraw Event Request (Student only, while still Pending)
requests.delete('/:type/:id', requireAuth, requireRole('student'), async (c) => {
  const user = c.get('authUser');
  const type = c.req.param('type');
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  if (type !== 'event') {
    return errorResponse(c, 400, 'INVALID_TYPE', 'Only event permission requests are supported.');
  }

  const { data: existing } = await supabase.from('event_requests').select('student_id, status').eq('id', id).single();
  if (!existing || existing.student_id !== user.id) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Request not found.');
  }
  if (existing.status !== 'Pending') {
    return errorResponse(c, 400, 'CANNOT_DELETE', 'Only requests with status "Pending" can be withdrawn.');
  }

  const now = new Date().toISOString();
  const { data: withdrawn, error: withdrawErr } = await supabase
    .from('event_requests')
    .update({ deleted_at: now })
    .eq('id', id)
    .eq('status', 'Pending')
    .select('id');
  if (withdrawErr) {
    return errorResponse(c, 500, 'WITHDRAW_FAILED', 'Could not withdraw the request. Please try again.');
  }
  if (!withdrawn || withdrawn.length === 0) {
    return errorResponse(c, 409, 'CANNOT_DELETE', 'This request was decided just now and can no longer be withdrawn.');
  }

  await logAudit(
    c,
    user.id,
    'WITHDRAW_REQUEST',
    'event_requests',
    id,
    existing,
    { deleted_at: now },
    c.req.header('CF-Connecting-IP') || ''
  );

  return c.json({ message: 'Request withdrawn successfully.' });
});

export default requests;
