import type { FacultyDesignation, RequestStatus } from './types';

// Pure mirror of supabase/migrations/20260301000002_functions.sql derive functions.
// Keep in sync with the SQL when changing workflow rules.

export const EVENT_APPROVERS: FacultyDesignation[] = ['student_counsellor', 'laukya', 'raju'];
export const MEDICAL_APPROVERS: FacultyDesignation[] = ['student_counsellor', 'raju', 'suresh'];

export interface ApprovalDecision {
  approver_role: FacultyDesignation;
  decision: 'approved' | 'rejected';
}

export function deriveEventStatus(
  approvals: ApprovalDecision[],
  hasProof: boolean,
  currentStatus: RequestStatus
): RequestStatus {
  if (currentStatus === 'Completed') return 'Completed';

  if (approvals.some((a) => a.decision === 'rejected')) return 'Rejected';

  const approvedRoles = new Set(
    approvals.filter((a) => a.decision === 'approved' && EVENT_APPROVERS.includes(a.approver_role)).map((a) => a.approver_role)
  );

  if (approvedRoles.size >= EVENT_APPROVERS.length) {
    return hasProof ? 'Proof Pending' : 'Approved';
  }
  if (approvedRoles.size > 0) return 'Partially Approved';
  return 'Pending';
}

export function deriveMedicalStatus(
  approvals: ApprovalDecision[],
  singleRejectionRejects: boolean
): RequestStatus {
  const eligible = approvals.filter((a) => MEDICAL_APPROVERS.includes(a.approver_role));

  if (eligible.some((a) => a.decision === 'approved')) return 'Approved';
  if (eligible.some((a) => a.decision === 'rejected') && singleRejectionRejects) return 'Rejected';
  return 'Pending';
}
