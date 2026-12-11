import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { DecisionSchema, MarkCompletedSchema } from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { notifyRequestDecision } from '../services/notification';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse, mapSupabaseError } from '../utils/response';
import { EVENT_APPROVERS, MEDICAL_APPROVERS, type Env } from '../config';

const approvals = new Hono<{ Bindings: Env }>();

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

// 1. Submit Approval Decision (Faculty only)
approvals.post(
  '/decision',
  requireAuth,
  requireRole('faculty', 'admin'),
  rateLimit({ max: 30, windowSeconds: 60 }),
  zValidator('json', DecisionSchema),
  async (c) => {
    const user = c.get('authUser');
    const profile = c.get('profile');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    // Idempotency check
    const idemp = await checkIdempotency(c.env, body.idempotencyKey);
    if (idemp.exists) {
      return c.json(idemp.responseBody, idemp.statusCode as 200);
    }

    const designation = profile.faculty_designation;
    if (!designation) {
      return errorResponse(c, 403, 'NO_DESIGNATION', 'You do not have a faculty designation assigned.');
    }

    // Role-authorization check based on request type
    if (body.requestType === 'event') {
      if (!EVENT_APPROVERS.includes(designation as any)) {
        return errorResponse(
          c,
          403,
          'NOT_EVENT_APPROVER',
          'Only Student Counsellor, Prof. Laukya, and Prof. Raju can approve external event requests.'
        );
      }
    } else if (body.requestType === 'medical') {
      if (!MEDICAL_APPROVERS.includes(designation as any)) {
        return errorResponse(
          c,
          403,
          'NOT_MEDICAL_APPROVER',
          'Only Student Counsellor, Prof. Raju, and Dr. Suresh can decide medical leave requests.'
        );
      }
    }

    const singleRejectionRejects = c.env.FEATURE_SINGLE_REJECTION_REJECTS !== 'false';

    // Execute atomic PostgreSQL function inside transaction
    const { data, error } = await supabase.rpc('process_request_decision', {
      p_request_type: body.requestType,
      p_request_id: body.requestId,
      p_approver_id: user.id,
      p_approver_role: designation,
      p_decision: body.decision,
      p_comment: body.comment || null,
      p_expected_version: body.expectedVersion,
      p_single_rejection_rejects: singleRejectionRejects
    });

    if (error) {
      const err = mapSupabaseError(error);
      return errorResponse(c, err.status, err.code, err.message);
    }

    await logAudit(
      c.env,
      user.id,
      `DECISION_${body.decision.toUpperCase()}`,
      'approvals',
      body.requestId,
      { version: body.expectedVersion },
      data,
      c.req.header('CF-Connecting-IP') || ''
    );

    // Optional email notification dispatch
    const table = body.requestType === 'event' ? 'event_requests' : 'medical_requests';
    const { data: reqData } = await supabase
      .from(table)
      .select('student_id, event_name, reason')
      .eq('id', body.requestId)
      .single();

    if (reqData) {
      const { data: studentUser } = await supabase.auth.admin.getUserById(reqData.student_id);
      if (studentUser?.user?.email) {
        const title = (reqData as any).event_name || (reqData as any).reason || 'Request';
        c.executionCtx.waitUntil(
          notifyRequestDecision(c.env, studentUser.user.email, title, data.newStatus)
        );
      }
    }

    const response = { success: true, ...data };
    await recordIdempotency(c.env, body.idempotencyKey, user.id, response, 200);

    return c.json(response);
  }
);

// 2. Mark Event Request Completed (Student Counsellor or Admin only)
approvals.post(
  '/complete',
  requireAuth,
  requireRole('faculty', 'admin'),
  rateLimit({ max: 20, windowSeconds: 60 }),
  zValidator('json', MarkCompletedSchema),
  async (c) => {
    const user = c.get('authUser');
    const profile = c.get('profile');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);

    // Check authorization: Student Counsellor or Admin only
    const isAuthorized =
      profile.role === 'admin' ||
      (profile.role === 'faculty' && profile.faculty_designation === 'student_counsellor');

    if (!isAuthorized) {
      return errorResponse(
        c,
        403,
        'FORBIDDEN',
        'Only the Student Counsellor or an Administrator can mark event requests completed.'
      );
    }

    // Idempotency check
    const idemp = await checkIdempotency(c.env, body.idempotencyKey);
    if (idemp.exists) {
      return c.json(idemp.responseBody, idemp.statusCode as 200);
    }

    // Verify proof exists and request is in Proof Pending or Approved status
    const { data: eventReq, error: fetchErr } = await supabase
      .from('event_requests')
      .select('status, version, student_id, event_name')
      .eq('id', body.requestId)
      .is('deleted_at', null)
      .single();

    if (fetchErr || !eventReq) {
      return errorResponse(c, 404, 'NOT_FOUND', 'Event request not found.');
    }

    if (eventReq.status !== 'Approved' && eventReq.status !== 'Proof Pending') {
      return errorResponse(
        c,
        400,
        'INVALID_STATUS',
        `Cannot mark completed while status is "${eventReq.status}". Must be Approved or Proof Pending.`
      );
    }

    const { data: proofDoc } = await supabase
      .from('documents')
      .select('id')
      .eq('request_type', 'event')
      .eq('request_id', body.requestId)
      .eq('category', 'event_proof')
      .is('deleted_at', null)
      .limit(1);

    if (!proofDoc || proofDoc.length === 0) {
      return errorResponse(
        c,
        400,
        'PROOF_MISSING',
        'Participation proof document must be uploaded before marking completed.'
      );
    }

    // Call stored procedure
    const { data, error } = await supabase.rpc('mark_event_completed', {
      p_request_id: body.requestId,
      p_reviewer_id: user.id,
      p_expected_version: body.expectedVersion,
      p_comment: body.comment || null
    });

    if (error) {
      const err = mapSupabaseError(error);
      return errorResponse(c, err.status, err.code, err.message);
    }

    await logAudit(
      c.env,
      user.id,
      'MARK_EVENT_COMPLETED',
      'event_requests',
      body.requestId,
      { version: body.expectedVersion, status: eventReq.status },
      data,
      c.req.header('CF-Connecting-IP') || ''
    );

    const response = { success: true, ...data };
    await recordIdempotency(c.env, body.idempotencyKey, user.id, response, 200);

    return c.json(response);
  }
);

export default approvals;
