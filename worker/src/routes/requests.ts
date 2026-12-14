import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  CreateEventRequestSchema,
  CreateMedicalRequestSchema,
  PaginationQuerySchema
} from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { getResolvedSteps } from '../services/approvals';
import { errorResponse, requestId, mapSupabaseError } from '../utils/response';
import type { Env } from '../config';

const requests = new Hono<{ Bindings: Env }>();

// Helper for checking and recording idempotency keys (24-hour validity)
async function checkIdempotency(
  env: Env,
  key: string,
  actorId: string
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

// 1. Dashboard Stats. Faculty see counts only for requests they can review.
requests.get('/stats', requireAuth, async (c) => {
  const user = c.get('authUser');
  const profile = c.get('profile');
  const supabase = getSupabase(c.env);
  const ZERO = '00000000-0000-0000-0000-000000000000';

  let eventQuery = supabase.from('event_requests').select('id, status', { count: 'exact' }).is('deleted_at', null);
  let medicalQuery = supabase.from('medical_requests').select('id, status', { count: 'exact' }).is('deleted_at', null);
  let recentEvents = supabase.from('event_requests').select('id, event_name, status, updated_at').is('deleted_at', null).order('updated_at', { ascending: false }).limit(5);
  let recentMedicals = supabase.from('medical_requests').select('id, reason, status, updated_at').is('deleted_at', null).order('updated_at', { ascending: false }).limit(5);

  // Whether this user holds an approval step, so they can act on that type.
  let holds = { event: true, medical: true };

  if (profile.role === 'student') {
    eventQuery = eventQuery.eq('student_id', user.id);
    medicalQuery = medicalQuery.eq('student_id', user.id);
    recentEvents = recentEvents.eq('student_id', user.id);
    recentMedicals = recentMedicals.eq('student_id', user.id);
  } else if (profile.role === 'faculty') {
    const eventSteps = await getResolvedSteps(c.env, 'event');
    const medicalSteps = await getResolvedSteps(c.env, 'medical');
    const { data: mine } = await supabase.from('profiles').select('id').eq('role', 'student').eq('counsellor_id', user.id);
    const myIds = (mine || []).map((r) => r.id);
    holds = {
      event: eventSteps.some((s) => s.faculty_id === user.id),
      medical: medicalSteps.some((s) => s.faculty_id === user.id)
    };
    // Same visibility as the request list: approvers see all, others see their own students.
    if (!holds.event) {
      eventQuery = myIds.length ? eventQuery.in('student_id', myIds) : eventQuery.eq('id', ZERO);
      recentEvents = myIds.length ? recentEvents.in('student_id', myIds) : recentEvents.eq('id', ZERO);
    }
    if (!holds.medical) {
      medicalQuery = myIds.length ? medicalQuery.in('student_id', myIds) : medicalQuery.eq('id', ZERO);
      recentMedicals = myIds.length ? recentMedicals.in('student_id', myIds) : recentMedicals.eq('id', ZERO);
    }
  }

  const [eventRes, medicalRes, eventsRecent, medicalsRecent] = await Promise.all([eventQuery, medicalQuery, recentEvents, recentMedicals]);

  const allRequests = [
    ...(eventRes.data || []).map((r) => ({ ...r, type: 'event' as const })),
    ...(medicalRes.data || []).map((r) => ({ ...r, type: 'medical' as const }))
  ];

  const pendingCount = allRequests.filter((r) => r.status === 'Pending' || r.status === 'Partially Approved').length;
  const approvedCount = allRequests.filter((r) => r.status === 'Approved' || r.status === 'Proof Pending').length;
  const rejectedCount = allRequests.filter((r) => r.status === 'Rejected').length;
  const completedCount = allRequests.filter((r) => r.status === 'Completed').length;

  // Pending requests this faculty member can still decide: they hold the step and have not decided yet.
  let awaitingMyDecision = 0;
  if (profile.role === 'faculty') {
    const { data: decided } = await supabase.from('approvals').select('request_id').eq('approver_id', user.id);
    const done = new Set((decided || []).map((a) => a.request_id));
    awaitingMyDecision = allRequests.filter(
      (r) => (r.status === 'Pending' || r.status === 'Partially Approved') && holds[r.type] && !done.has(r.id)
    ).length;
  }

  const recentActivity = [
    ...(eventsRecent.data || []).map((r) => ({
      id: r.id,
      type: 'event' as const,
      title: r.event_name,
      status: r.status,
      updatedAt: r.updated_at
    })),
    ...(medicalsRecent.data || []).map((r) => ({
      id: r.id,
      type: 'medical' as const,
      title: r.reason.length > 30 ? r.reason.slice(0, 30) + '...' : r.reason,
      status: r.status,
      updatedAt: r.updated_at
    }))
  ]
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 5);

  return c.json({
    pendingCount,
    approvedCount,
    rejectedCount,
    completedCount,
    awaitingMyDecision,
    recentActivity
  });
});

// 2. List Requests (Cursor-based Pagination, 50 per page, status filter, search)
requests.get('/', requireAuth, zValidator('query', PaginationQuerySchema), async (c) => {
  const user = c.get('authUser');
  const profile = c.get('profile');
  const { limit, cursor, status, search } = c.req.valid('query');
  const supabase = getSupabase(c.env);

  // Event requests query
  let eQuery = supabase
    .from('event_requests')
    .select('*, profiles!student_id(name, dept, student_id, year, phone)')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);

  // Medical requests query
  let mQuery = supabase
    .from('medical_requests')
    .select('*, profiles!student_id(name, dept, student_id, year, phone)')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (profile.role === 'student') {
    eQuery = eQuery.eq('student_id', user.id);
    mQuery = mQuery.eq('student_id', user.id);
  } else if (profile.role === 'faculty') {
    const [medicalSteps, eventSteps] = await Promise.all([
      getResolvedSteps(c.env, 'medical'),
      getResolvedSteps(c.env, 'event')
    ]);
    // Medical: approvers see all. A counsellor sees only their own students.
    const canViewMedical = medicalSteps.some((s) => s.faculty_id === user.id);
    if (!canViewMedical) {
      const { data: mine } = await supabase.from('profiles').select('id').eq('role', 'student').eq('counsellor_id', user.id);
      const myIds = (mine || []).map((row) => row.id);
      mQuery = myIds.length
        ? mQuery.in('student_id', myIds)
        : mQuery.eq('id', '00000000-0000-0000-0000-000000000000');
    }

    // Approvers see the whole queue. Other faculty see only their own students.
    const holdsEventStep = eventSteps.some((s) => s.faculty_id === user.id);
    if (!holdsEventStep) {
      const { data: assigned } = await supabase
        .from('profiles')
        .select('id')
        .eq('role', 'student')
        .eq('counsellor_id', user.id);
      const ids = (assigned || []).map((row) => row.id);
      if (ids.length === 0) {
        eQuery = eQuery.eq('id', '00000000-0000-0000-0000-000000000000');
      } else {
        eQuery = eQuery.in('student_id', ids);
      }
    }
  }

  if (status) {
    eQuery = eQuery.eq('status', status);
    mQuery = mQuery.eq('status', status);
  }

  if (search) {
    eQuery = eQuery.ilike('event_name', `%${search}%`);
    mQuery = mQuery.ilike('reason', `%${search}%`);
  }

  if (cursor) {
    eQuery = eQuery.lt('created_at', cursor);
    mQuery = mQuery.lt('created_at', cursor);
  }

  const [eRes, mRes] = await Promise.all([eQuery, mQuery]);

  const items = [
    ...(eRes.data || []).map((r) => ({
      ...r,
      request_type: 'event',
      student_name: r.profiles?.name,
      student_dept: r.profiles?.dept,
      approvals: [] as any[]
    })),
    ...(mRes.data || []).map((r) => ({
      ...r,
      request_type: 'medical',
      student_name: r.profiles?.name,
      student_dept: r.profiles?.dept,
      approvals: [] as any[]
    }))
  ]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, limit);

  // Attach decisions. An internal comment is only sent to its author.
  if (items.length > 0) {
    const { data: approvalsData } = await supabase
      .from('approvals')
      .select('*')
      .in('request_id', items.map((i) => i.id));

    for (const item of items) {
      item.approvals = (approvalsData || [])
        .filter((a) => a.request_id === item.id && a.request_type === item.request_type)
        .map((a) => ({
          ...a,
          comment: a.approver_id === user.id ? a.comment : null
        }));
    }
  }

  const nextCursor = items.length === limit ? items[items.length - 1].created_at : null;

  return c.json({
    data: items,
    nextCursor,
    hasMore: !!nextCursor
  });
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
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    // Idempotency check
    const idemp = await checkIdempotency(c.env, body.idempotencyKey, user.id);
    if (idemp.exists) {
      return c.json(idemp.responseBody, idemp.statusCode as 200);
    }

    const { data, error } = await supabase
      .from('event_requests')
      .insert({
        student_id: user.id,
        event_name: body.eventName,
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

    await logAudit(
      c.env,
      user.id,
      'CREATE_EVENT_REQUEST',
      'event_requests',
      data.id,
      null,
      data,
      c.req.header('CF-Connecting-IP') || ''
    );

    const response = { success: true, request: data };
    await recordIdempotency(c.env, body.idempotencyKey, user.id, response, 201);

    return c.json(response, 201);
  }
);

// 4. Create Medical Leave Request (Student only, with Idempotency Key)
requests.post(
  '/medical',
  requireAuth,
  requireRole('student'),
  rateLimit({ max: 15, windowSeconds: 60 }),
  zValidator('json', CreateMedicalRequestSchema),
  async (c) => {
    const user = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    // Idempotency check
    const idemp = await checkIdempotency(c.env, body.idempotencyKey, user.id);
    if (idemp.exists) {
      return c.json(idemp.responseBody, idemp.statusCode as 200);
    }

    const { data, error } = await supabase
      .from('medical_requests')
      .insert({
        student_id: user.id,
        leave_start: body.leaveStart,
        leave_end: body.leaveEnd,
        reason: body.reason,
        patient_name: body.patientName,
        patient_id: body.patientId,
        patient_phone: body.patientPhone,
        patient_year: body.patientYear,
        status: 'Pending',
        version: 1
      })
      .select()
      .single();

    if (error) {
      const err = mapSupabaseError(error);
      return errorResponse(c, err.status, err.code, err.message);
    }

    await logAudit(
      c.env,
      user.id,
      'CREATE_MEDICAL_REQUEST',
      'medical_requests',
      data.id,
      null,
      data,
      c.req.header('CF-Connecting-IP') || ''
    );

    const response = { success: true, request: data };
    await recordIdempotency(c.env, body.idempotencyKey, user.id, response, 201);

    return c.json(response, 201);
  }
);

// 5. Get Request Detail by ID and Type (with Approvals Timeline and Documents)
requests.get('/:type/:id', requireAuth, async (c) => {
  const user = c.get('authUser');
  const profile = c.get('profile');
  const type = c.req.param('type');
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  if (type !== 'event' && type !== 'medical') {
    return errorResponse(c, 400, 'INVALID_TYPE', 'Type must be "event" or "medical"');
  }

  const table = type === 'event' ? 'event_requests' : 'medical_requests';
  const { data: requestRecord, error: reqErr } = await supabase
    .from(table)
    .select('*, profiles!student_id(name, dept, student_id, year, phone, email, display_name, counsellor_id)')
    .eq('id', id)
    .is('deleted_at', null)
    .single();

  if (reqErr || !requestRecord) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Request not found.');
  }

  // Authorization check
  if (profile.role === 'student' && requestRecord.student_id !== user.id) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You can only view your own requests.');
  }

  if (profile.role === 'faculty') {
    if (type === 'medical') {
      const medicalSteps = await getResolvedSteps(c.env, 'medical');
      const ownerCounsellorMedical = (requestRecord.profiles as { counsellor_id?: string | null } | null)?.counsellor_id;
      if (!medicalSteps.some((s) => s.faculty_id === user.id) && ownerCounsellorMedical !== user.id) {
        return errorResponse(c, 403, 'FORBIDDEN', 'You are not an authorized reviewer for medical leaves.');
      }
    } else {
      const eventSteps = await getResolvedSteps(c.env, 'event');
      const holdsEventStep = eventSteps.some((s) => s.faculty_id === user.id);
      const ownerCounsellor = (requestRecord.profiles as { counsellor_id?: string | null } | null)?.counsellor_id;
      if (!holdsEventStep && ownerCounsellor !== user.id) {
        return errorResponse(c, 403, 'FORBIDDEN', 'This request is not for one of your assigned students.');
      }
    }
  }

  // Fetch approvals timeline
  const { data: approvalsData } = await supabase
    .from('approvals')
    .select('*, profiles!approver_id(name)')
    .eq('request_type', type)
    .eq('request_id', id)
    .order('decided_at', { ascending: true });

  // Private notes stay with their author. Everyone else gets null.
  const approvals = (approvalsData || []).map((a) => ({
    ...a,
    approver_name: a.profiles?.name,
    comment: a.approver_id === user.id ? a.comment : null
  }));

  // Fetch documents
  const { data: docsData } = await supabase
    .from('documents')
    .select('*')
    .eq('request_type', type)
    .eq('request_id', id)
    .is('deleted_at', null);

  // Approver names and call signs that students see on the timeline.
  const approvers = await getResolvedSteps(c.env, type);

  // The counsellor assigned to this student.
  let counsellor: {
    id: string;
    name: string;
    call_sign: string;
    designation: string | null;
    dept: string | null;
    email: string | null;
  } | null = null;
  const studentProfile = requestRecord.profiles as
    | { counsellor_id?: string | null; name?: string; dept?: string }
    | null;
  if (studentProfile?.counsellor_id) {
    const { data: c } = await supabase
      .from('profiles')
      .select('id, name, display_name, designation, dept, email')
      .eq('id', studentProfile.counsellor_id)
      .single();
    if (c) {
      counsellor = {
        id: c.id,
        name: c.name,
        call_sign: c.display_name || c.name,
        designation: c.designation,
        dept: c.dept,
        email: c.email
      };
    }
  }

  return c.json({
    request: {
      ...requestRecord,
      request_type: type,
      student_name: requestRecord.profiles?.name,
      student_dept: requestRecord.profiles?.dept,
      approvals,
      documents: docsData || []
    },
    approvers,
    counsellor
  });
});

// 6. Soft-delete Request (Student only, while still Pending)
requests.delete('/:type/:id', requireAuth, requireRole('student'), async (c) => {
  const user = c.get('authUser');
  const type = c.req.param('type');
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  if (type !== 'event' && type !== 'medical') {
    return errorResponse(c, 400, 'INVALID_TYPE', 'Type must be "event" or "medical"');
  }

  const table = type === 'event' ? 'event_requests' : 'medical_requests';
  const { data: existing } = await supabase.from(table).select('student_id, status').eq('id', id).single();

  if (!existing || existing.student_id !== user.id) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Request not found.');
  }

  if (existing.status !== 'Pending') {
    return errorResponse(c, 400, 'CANNOT_DELETE', 'Only requests with status "Pending" can be withdrawn.');
  }

  // Soft-delete only. Status is checked again in the same update, so a request decided after the check above is not withdrawn.
  const { data: withdrawn, error: withdrawErr } = await supabase
    .from(table)
    .update({ deleted_at: new Date().toISOString() })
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
    c.env,
    user.id,
    'WITHDRAW_REQUEST',
    table,
    id,
    existing,
    { deleted_at: new Date().toISOString() },
    c.req.header('CF-Connecting-IP') || ''
  );

  return c.json({ message: 'Request withdrawn successfully.' });
});

export default requests;
