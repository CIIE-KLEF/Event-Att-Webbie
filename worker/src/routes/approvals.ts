import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { DecisionSchema, MarkCompletedSchema } from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { notifyRequestDecision } from '../services/notification';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse, mapSupabaseError } from '../utils/response';
import { getResolvedSteps, resolveApproverKey } from '../services/approvals';
import { hasPermission } from '../services/permissions';
import { notifyMentor, notifyStudent } from '../services/participation';
import type { Env } from '../config';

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

// 1. Submit Approval Decision (Faculty only, or admin for any step)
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

    // Granular approval permission. The assigned step is still required, so a
    // permission alone can never bypass the mandatory approval chain.
    if (profile.role === 'faculty') {
      const needed = body.decision === 'approved' ? 'events.approve' : 'events.reject';
      if (!(await hasPermission(c.env, profile, needed))) {
        return errorResponse(
          c,
          403,
          'FORBIDDEN',
          `You do not have permission to ${body.decision === 'approved' ? 'approve' : 'reject'} event requests.`
        );
      }
    }

    // The approver step comes from the editable hierarchy. The first step is
    // the student's own counsellor, so look up that counsellor first.
    const { data: reqRow } = await supabase.from('event_requests').select('student_id').eq('id', body.requestId).maybeSingle();
    const { data: owner } = reqRow
      ? await supabase.from('profiles').select('counsellor_id').eq('id', reqRow.student_id).maybeSingle()
      : { data: null };
    const approverKey = await resolveApproverKey(
      c.env,
      profile,
      body.requestType,
      body.approverKey || null,
      owner?.counsellor_id || null
    );

    if (!approverKey) {
      return errorResponse(
        c,
        403,
        'NOT_APPROVER',
        'You are not an approver for this request type. Ask an administrator to update the approval hierarchy.'
      );
    }

    // Execute atomic PostgreSQL function inside transaction
    const { data, error } = await supabase.rpc('process_request_decision', {
      p_request_type: body.requestType,
      p_request_id: body.requestId,
      p_approver_id: user.id,
      p_approver_key: approverKey,
      p_decision: body.decision,
      p_comment: body.comment || null,
      p_expected_version: body.expectedVersion,
      p_single_rejection_rejects: true,
      p_public_response: body.publicResponse || null
    });

    if (error) {
      const err = mapSupabaseError(error);
      return errorResponse(c, err.status, err.code, err.message);
    }

    await logAudit(
      c,
      user.id,
      `DECISION_${body.decision.toUpperCase()}`,
      'approvals',
      body.requestId,
      { version: body.expectedVersion, approverKey },
      data,
      c.req.header('CF-Connecting-IP') || '',
      {
        targetLabel: `Event request ${body.requestId}`,
        permissionResult: profile.role === 'admin' ? 'Allowed: administrator' : `Allowed: events.${body.decision === 'approved' ? 'approve' : 'reject'} + assigned step ${approverKey}`,
        dbResult: 'process_request_decision completed',
        timeline: [
          { step: 'Checked permission and assigned step', detail: approverKey, ok: true },
          { step: 'Saved decision', detail: body.decision, ok: true },
          { step: 'Recalculated request status', detail: String((data as { newStatus?: string } | null)?.newStatus || ''), ok: true }
        ]
      }
    );

    // Optional email notification dispatch
    const { data: reqData } = await supabase
      .from('event_requests')
      .select('student_id, event_name')
      .eq('id', body.requestId)
      .single();

    if (reqData) {
      const { data: studentUser } = await supabase.auth.admin.getUserById(reqData.student_id);
      if (studentUser?.user?.email) {
        const title = reqData.event_name || 'Request';
        c.executionCtx.waitUntil(
          notifyRequestDecision(c.env, studentUser.user.email, title, data.newStatus)
        );
      }
      // Final approved or rejected outcomes go to the student's active mentor.
      const newStatus = (data as { newStatus?: string } | null)?.newStatus;
      if (newStatus === 'Approved' || newStatus === 'Rejected') {
        const { data: studentProfile } = await supabase
          .from('profiles')
          .select('name')
          .eq('id', reqData.student_id)
          .maybeSingle();
        c.executionCtx.waitUntil(
          notifyMentor(
            c.env,
            reqData.student_id as string,
            newStatus === 'Approved' ? 'request_approved' : 'request_rejected',
            {
              requestId: body.requestId,
              studentName: (studentProfile?.name as string) || 'A student',
              eventName: reqData.event_name || 'an event',
              eventId: body.requestId
            }
          ).catch((err) => console.error('[mentor-notify] decision failed', err))
        );
        c.executionCtx.waitUntil(
          notifyStudent(
            c.env,
            reqData.student_id as string,
            newStatus === 'Approved' ? 'request_approved' : 'request_rejected',
            {
              requestId: body.requestId,
              eventName: reqData.event_name || 'an event'
            }
          ).catch((err) => console.error('[student-notify] decision failed', err))
        );
      }
    }

    const response = { success: true, approverKey, ...data };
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

    // Only the student's own counsellor (first step) or an admin may complete it.
    let isAuthorized = profile.role === 'admin';
    if (!isAuthorized) {
      const { data: reqRow } = await supabase
        .from('event_requests')
        .select('student_id')
        .eq('id', body.requestId)
        .is('deleted_at', null)
        .maybeSingle();
      const { data: owner } = reqRow
        ? await supabase.from('profiles').select('counsellor_id').eq('id', reqRow.student_id).maybeSingle()
        : { data: null };
      const steps = await getResolvedSteps(c.env, 'event', undefined, owner?.counsellor_id);
      isAuthorized = steps[0]?.faculty_id === user.id;
    }

    if (!isAuthorized) {
      return errorResponse(
        c,
        403,
        'FORBIDDEN',
        'Only the first approver in the event hierarchy or an administrator can mark event requests completed.'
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
      c,
      user.id,
      'MARK_EVENT_COMPLETED',
      'event_requests',
      body.requestId,
      { version: body.expectedVersion, status: eventReq.status },
      data,
      c.req.header('CF-Connecting-IP') || '',
      {
        targetLabel: `Event request ${body.requestId}`,
        permissionResult: profile.role === 'admin' ? 'Allowed: administrator' : 'Allowed: first approver step',
        dbResult: 'mark_event_completed completed'
      }
    );

    const response = { success: true, ...data };
    await recordIdempotency(c.env, body.idempotencyKey, user.id, response, 200);

    // Participation is now verified: tell the active mentor.
    const { data: studentProfile } = await supabase
      .from('profiles')
      .select('name')
      .eq('id', eventReq.student_id as string)
      .maybeSingle();
    c.executionCtx.waitUntil(
      notifyMentor(c.env, eventReq.student_id as string, 'participation_verified', {
        requestId: body.requestId,
        studentName: (studentProfile?.name as string) || 'A student',
        eventName: eventReq.event_name || 'an event',
        eventId: body.requestId
      }).catch((err) => console.error('[mentor-notify] verified failed', err))
    );
    c.executionCtx.waitUntil(
      notifyStudent(c.env, eventReq.student_id as string, 'participation_verified', {
        requestId: body.requestId,
        eventName: eventReq.event_name || 'an event'
      }).catch((err) => console.error('[student-notify] verified failed', err))
    );

    return c.json(response);
  }
);

export default approvals;
