import type { RequestStatus } from './types';

// Pure mirror of the current approval workflow. Each approval step key must
// approve. The Worker reads the live step list from the approval_steps table.

export interface ApprovalDecision {
  approver_key: string;
  decision: 'approved' | 'rejected';
}

export function deriveEventStatus(
  approvals: ApprovalDecision[],
  hasProof: boolean,
  currentStatus: RequestStatus,
  requiredApprovals = 3
): RequestStatus {
  if (currentStatus === 'Completed') return 'Completed';
  if (approvals.some((a) => a.decision === 'rejected')) return 'Rejected';

  const approvedKeys = new Set(
    approvals.filter((a) => a.decision === 'approved').map((a) => a.approver_key)
  );

  if (approvedKeys.size >= requiredApprovals) {
    return hasProof ? 'Proof Pending' : 'Approved';
  }
  if (approvedKeys.size > 0) return 'Partially Approved';
  return 'Pending';
}

export function deriveMedicalStatus(
  approvals: ApprovalDecision[],
  singleRejectionRejects: boolean
): RequestStatus {
  if (approvals.some((a) => a.decision === 'approved')) return 'Approved';
  if (approvals.some((a) => a.decision === 'rejected') && singleRejectionRejects) return 'Rejected';
  return 'Pending';
}
