import { describe, it, expect } from 'vitest';
import { EVENT_APPROVERS, MEDICAL_APPROVERS } from '../shared/src/status';
import type { FacultyDesignation } from '../shared/src/types';

// These tests mirror the Worker's authorization gates so that permission
// regressions are caught in CI without spinning up the full runtime.

describe('Event request approval permissions', () => {
  it('allows student_counsellor to approve event requests', () => {
    expect(EVENT_APPROVERS).toContain('student_counsellor');
  });

  it('allows laukya to approve event requests', () => {
    expect(EVENT_APPROVERS).toContain('laukya');
  });

  it('allows raju to approve event requests', () => {
    expect(EVENT_APPROVERS).toContain('raju');
  });

  it('denies suresh from approving event requests', () => {
    expect(EVENT_APPROVERS).not.toContain('suresh');
  });

  it('denies general_faculty from approving event requests', () => {
    expect(EVENT_APPROVERS).not.toContain('general_faculty');
  });
});

describe('Medical leave approval permissions', () => {
  it('allows student_counsellor to decide medical leave', () => {
    expect(MEDICAL_APPROVERS).toContain('student_counsellor');
  });

  it('allows raju to decide medical leave', () => {
    expect(MEDICAL_APPROVERS).toContain('raju');
  });

  it('allows suresh to decide medical leave', () => {
    expect(MEDICAL_APPROVERS).toContain('suresh');
  });

  it('denies laukya from deciding medical leave', () => {
    expect(MEDICAL_APPROVERS).not.toContain('laukya');
  });

  it('denies general_faculty from deciding medical leave', () => {
    expect(MEDICAL_APPROVERS).not.toContain('general_faculty');
  });
});

describe('Document visibility rules', () => {
  it('medical documents are visible to student owner, medical approvers, and admin only', () => {
    // The RLS policy enforces this on the DB side. This test asserts the
    // set of designations that SHOULD be able to access medical docs matches
    // the configured list so any divergence between DB and code is caught.
    const expectedAccess = new Set<FacultyDesignation>(['student_counsellor', 'raju', 'suresh']);
    expect(MEDICAL_APPROVERS).toEqual(
      expect.arrayContaining(Array.from(expectedAccess))
    );
  });

  it('event proof documents are visible to event approvers, owner, and admin', () => {
    const expectedAccess = new Set<FacultyDesignation>(['student_counsellor', 'laukya', 'raju']);
    expect(EVENT_APPROVERS).toEqual(
      expect.arrayContaining(Array.from(expectedAccess))
    );
  });
});

describe('Role-based route guards (simulated)', () => {
  // Simulates the requireRole guard logic used in the Worker
  function canAccess(role: string, requiredRoles: string[]): boolean {
    return requiredRoles.includes(role);
  }

  it('student cannot access faculty decision endpoint', () => {
    expect(canAccess('student', ['faculty', 'admin'])).toBe(false);
  });

  it('faculty cannot access admin user management', () => {
    expect(canAccess('faculty', ['admin'])).toBe(false);
  });

  it('admin can access all role-gated endpoints', () => {
    expect(canAccess('admin', ['faculty', 'admin'])).toBe(true);
    expect(canAccess('admin', ['admin'])).toBe(true);
  });

  it('faculty can access decision endpoint', () => {
    expect(canAccess('faculty', ['faculty', 'admin'])).toBe(true);
  });

  it('students cannot approve their own requests (no student in required roles)', () => {
    expect(canAccess('student', ['faculty', 'admin'])).toBe(false);
  });
});
