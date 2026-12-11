import { describe, it, expect } from 'vitest';
import { deriveEventStatus, deriveMedicalStatus, type ApprovalDecision } from '../shared/src/status';

const step = (key: string, decision: 'approved' | 'rejected' = 'approved'): ApprovalDecision => ({
  approver_key: key,
  decision
});

describe('deriveEventStatus', () => {
  it('returns Pending with no approvals', () => {
    expect(deriveEventStatus([], false, 'Pending')).toBe('Pending');
  });

  it('returns Partially Approved with 1 or 2 approvals', () => {
    expect(deriveEventStatus([step('faculty:a')], false, 'Partially Approved')).toBe('Partially Approved');
    expect(deriveEventStatus([step('faculty:a'), step('faculty:b')], false, 'Partially Approved')).toBe(
      'Partially Approved'
    );
  });

  it('returns Approved with all required approvals and no proof', () => {
    expect(
      deriveEventStatus([step('faculty:a'), step('faculty:b'), step('faculty:c')], false, 'Approved')
    ).toBe('Approved');
  });

  it('returns Proof Pending with all approvals and proof present', () => {
    expect(
      deriveEventStatus([step('faculty:a'), step('faculty:b'), step('faculty:c')], true, 'Proof Pending')
    ).toBe('Proof Pending');
  });

  it('returns Rejected when any approver rejects', () => {
    expect(
      deriveEventStatus([step('faculty:a'), step('faculty:b', 'rejected')], false, 'Rejected')
    ).toBe('Rejected');
  });

  it('follows a custom number of required steps', () => {
    expect(deriveEventStatus([step('faculty:a')], false, 'Pending', 1)).toBe('Approved');
  });

  it('preserves Completed status', () => {
    expect(deriveEventStatus([], true, 'Completed')).toBe('Completed');
  });
});

describe('deriveMedicalStatus', () => {
  it('returns Pending with no approvals', () => {
    expect(deriveMedicalStatus([], true)).toBe('Pending');
  });

  it('returns Approved when any approver approves', () => {
    expect(deriveMedicalStatus([step('faculty:a')], true)).toBe('Approved');
  });

  it('returns Rejected on a single rejection by default', () => {
    expect(deriveMedicalStatus([step('faculty:a', 'rejected')], true)).toBe('Rejected');
  });

  it('stays Pending on rejection when the rule is off', () => {
    expect(deriveMedicalStatus([step('faculty:a', 'rejected')], false)).toBe('Pending');
  });

  it('approval takes precedence over rejection', () => {
    expect(
      deriveMedicalStatus([step('faculty:a'), step('faculty:b', 'rejected')], true)
    ).toBe('Approved');
  });
});
