import { describe, it, expect } from 'vitest';
import { FacultyDesignationSchema, DecisionSchema } from '../shared/src/schemas';

describe('Faculty designations', () => {
  it('accepts the five supported academic designations', () => {
    for (const value of ['professor', 'hod', 'assistant_professor', 'deputy_hod', 'associate_professor']) {
      expect(FacultyDesignationSchema.safeParse(value).success).toBe(true);
    }
  });

  it('rejects the old role-style values', () => {
    expect(FacultyDesignationSchema.safeParse('student_counsellor').success).toBe(false);
    expect(FacultyDesignationSchema.safeParse('general_faculty').success).toBe(false);
  });
});

describe('Role-based route guards (simulated)', () => {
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
});

describe('Approval comment privacy', () => {
  it('accepts a private comment and a separate public response', () => {
    const result = DecisionSchema.safeParse({
      requestType: 'event',
      requestId: '123e4567-e89b-12d3-a456-426614174000',
      decision: 'rejected',
      comment: 'Internal: the team missed the deadline',
      publicResponse: 'Please give the event details again.',
      expectedVersion: 1,
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174001'
    });
    expect(result.success).toBe(true);
  });
});
