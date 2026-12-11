import { describe, it, expect } from 'vitest';
import {
  deriveEventStatus,
  deriveMedicalStatus,
  EVENT_APPROVERS,
  MEDICAL_APPROVERS,
  type ApprovalDecision
} from '../shared/src/status';

describe('deriveEventStatus', () => {
  it('returns Pending with no approvals', () => {
    expect(deriveEventStatus([], false, 'Pending')).toBe('Pending');
  });

  it('returns Partially Approved with 1 or 2 approvals', () => {
    const one: ApprovalDecision[] = [{ approver_role: 'student_counsellor', decision: 'approved' }];
    expect(deriveEventStatus(one, false, 'Partially Approved')).toBe('Partially Approved');

    const two: ApprovalDecision[] = [
      { approver_role: 'student_counsellor', decision: 'approved' },
      { approver_role: 'laukya', decision: 'approved' }
    ];
    expect(deriveEventStatus(two, false, 'Partially Approved')).toBe('Partially Approved');
  });

  it('returns Approved with all 3 approvals and no proof', () => {
    const three: ApprovalDecision[] = [
      { approver_role: 'student_counsellor', decision: 'approved' },
      { approver_role: 'laukya', decision: 'approved' },
      { approver_role: 'raju', decision: 'approved' }
    ];
    expect(deriveEventStatus(three, false, 'Approved')).toBe('Approved');
  });

  it('returns Proof Pending with all 3 approvals and proof present', () => {
    const three: ApprovalDecision[] = [
      { approver_role: 'student_counsellor', decision: 'approved' },
      { approver_role: 'laukya', decision: 'approved' },
      { approver_role: 'raju', decision: 'approved' }
    ];
    expect(deriveEventStatus(three, true, 'Proof Pending')).toBe('Proof Pending');
  });

  it('returns Rejected when any approver rejects', () => {
    const mixed: ApprovalDecision[] = [
      { approver_role: 'student_counsellor', decision: 'approved' },
      { approver_role: 'raju', decision: 'rejected' }
    ];
    expect(deriveEventStatus(mixed, false, 'Rejected')).toBe('Rejected');
  });

  it('ignores non-required roles', () => {
    const irrelevant: ApprovalDecision[] = [{ approver_role: 'suresh' as any, decision: 'approved' }];
    expect(deriveEventStatus(irrelevant, false, 'Pending')).toBe('Pending');
  });

  it('preserves Completed status regardless of approvals', () => {
    const three: ApprovalDecision[] = [
      { approver_role: 'student_counsellor', decision: 'approved' },
      { approver_role: 'laukya', decision: 'approved' },
      { approver_role: 'raju', decision: 'approved' }
    ];
    expect(deriveEventStatus(three, true, 'Completed')).toBe('Completed');
  });
});

describe('deriveMedicalStatus', () => {
  it('returns Pending with no approvals', () => {
    expect(deriveMedicalStatus([], true)).toBe('Pending');
  });

  it('returns Approved when any eligible approver approves', () => {
    const approval: ApprovalDecision[] = [{ approver_role: 'raju', decision: 'approved' }];
    expect(deriveMedicalStatus(approval, true)).toBe('Approved');
  });

  it('returns Rejected immediately on single rejection (default)', () => {
    const rejection: ApprovalDecision[] = [{ approver_role: 'suresh', decision: 'rejected' }];
    expect(deriveMedicalStatus(rejection, true)).toBe('Rejected');
  });

  it('stays Pending on single rejection when singleRejectionRejects is false', () => {
    const rejection: ApprovalDecision[] = [{ approver_role: 'suresh', decision: 'rejected' }];
    expect(deriveMedicalStatus(rejection, false)).toBe('Pending');
  });

  it('approval takes precedence over rejection', () => {
    const mixed: ApprovalDecision[] = [
      { approver_role: 'raju', decision: 'approved' },
      { approver_role: 'suresh', decision: 'rejected' }
    ];
    expect(deriveMedicalStatus(mixed, true)).toBe('Approved');
  });

  it('ignores non-eligible approvers', () => {
    const irrelevant: ApprovalDecision[] = [{ approver_role: 'laukya' as any, decision: 'approved' }];
    expect(deriveMedicalStatus(irrelevant, true)).toBe('Pending');
  });
});

describe('Approver constants', () => {
  it('has 3 event approvers', () => {
    expect(EVENT_APPROVERS).toHaveLength(3);
    expect(EVENT_APPROVERS).toContain('student_counsellor');
    expect(EVENT_APPROVERS).toContain('laukya');
    expect(EVENT_APPROVERS).toContain('raju');
  });

  it('has 3 medical approvers', () => {
    expect(MEDICAL_APPROVERS).toHaveLength(3);
    expect(MEDICAL_APPROVERS).toContain('student_counsellor');
    expect(MEDICAL_APPROVERS).toContain('raju');
    expect(MEDICAL_APPROVERS).toContain('suresh');
  });

  it('raju is shared between event and medical', () => {
    expect(EVENT_APPROVERS).toContain('raju');
    expect(MEDICAL_APPROVERS).toContain('raju');
  });
});
