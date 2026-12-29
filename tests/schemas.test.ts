import { describe, it, expect } from 'vitest';
import {
  CreateEventRequestSchema,
  yearField,
  phoneField,
  DecisionSchema,
  LoginSchema,
  MarkCompletedSchema,
  CreateFacultySchema,
  CreateStudentSchema,
  PaginationQuerySchema,
  EventInputSchema,
  EventStatusChangeSchema,
  EventImportSchema,
  FacultyPermissionsSchema
} from '../shared/src/schemas';

const eventExtras = {
  requesterName: 'Alex Fernandes',
  requesterId: 'USN-1001',
  requesterPhone: '9876543210',
  requesterYear: 'Y23',
  teamName: 'Code Raiders',
  teamLeaderName: 'Alex Fernandes',
  teamLeaderId: 'USN-1001',
  teamLeaderPhone: '9876543210',
  teamLeaderYear: 'Y23',
  members: []
};


describe('CreateEventRequestSchema', () => {
  it('accepts valid payload', () => {
    const result = CreateEventRequestSchema.safeParse({
      ...eventExtras,
      eventName: 'AI Hackathon 2026',
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      venue: 'IIT Hyderabad',
      purpose: 'Competitive programming event',
      details: 'Full-day hackathon with mentorship',
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174000'
    });
    expect(result.success).toBe(true);
  });

  it('rejects end date before start date', () => {
    const result = CreateEventRequestSchema.safeParse({
      ...eventExtras,
      eventName: 'AI Hackathon 2026',
      startDate: '2026-04-15',
      endDate: '2026-04-10',
      venue: 'IIT Hyderabad',
      purpose: 'Competitive programming event',
      details: 'Full-day hackathon with mentorship',
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174000'
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes('endDate'))).toBe(true);
    }
  });

  it('rejects invalid date format', () => {
    const result = CreateEventRequestSchema.safeParse({
      ...eventExtras,
      eventName: 'AI Hackathon 2026',
      startDate: '10/04/2026',
      endDate: '12/04/2026',
      venue: 'IIT Hyderabad',
      purpose: 'Competitive programming event',
      details: 'Full-day hackathon with mentorship',
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174000'
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-UUID idempotency key', () => {
    const result = CreateEventRequestSchema.safeParse({
      ...eventExtras,
      eventName: 'AI Hackathon 2026',
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      venue: 'IIT Hyderabad',
      purpose: 'Competitive programming event',
      details: 'Full-day hackathon',
      idempotencyKey: 'not-a-uuid'
    });
    expect(result.success).toBe(false);
  });

  it('rejects empty venue', () => {
    const result = CreateEventRequestSchema.safeParse({
      ...eventExtras,
      eventName: 'AI Hackathon 2026',
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      venue: '',
      purpose: 'Competitive programming event',
      details: 'Full-day hackathon',
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174000'
    });
    expect(result.success).toBe(false);
  });
});

const validEventInput = {
  title: 'National Incubator 2027',
  organisation: 'AIC-BAMU Foundation',
  category: 'National Incubator',
  description: 'Support for early-stage student innovators.',
  applicationDeadline: '2027-03-30T18:00:00+05:30',
  registrationUrl: 'https://example.org/apply',
  eventMode: 'online'
};

describe('EventInputSchema', () => {
  it('accepts a valid event', () => {
    expect(EventInputSchema.safeParse(validEventInput).success).toBe(true);
  });

  it('turns empty optional fields into null', () => {
    const result = EventInputSchema.safeParse({ ...validEventInput, eligibility: '', timezone: '   ' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.eligibility).toBeNull();
      expect(result.data.timezone).toBeNull();
    }
  });

  it('rejects a short title and missing description', () => {
    expect(EventInputSchema.safeParse({ ...validEventInput, title: 'ab' }).success).toBe(false);
    expect(EventInputSchema.safeParse({ ...validEventInput, description: 'short' }).success).toBe(false);
  });

  it('rejects a bad registration link and a deadline without offset', () => {
    expect(EventInputSchema.safeParse({ ...validEventInput, registrationUrl: 'not-a-url' }).success).toBe(false);
    expect(EventInputSchema.safeParse({ ...validEventInput, applicationDeadline: '2027-03-30' }).success).toBe(false);
  });

  it('rejects an unknown event mode', () => {
    expect(EventInputSchema.safeParse({ ...validEventInput, eventMode: 'hybrid-ish' }).success).toBe(false);
  });
});

describe('EventStatusChangeSchema and EventImportSchema', () => {
  it('allows only draft, published or archived', () => {
    expect(EventStatusChangeSchema.safeParse({ status: 'published' }).success).toBe(true);
    expect(EventStatusChangeSchema.safeParse({ status: 'deleted' }).success).toBe(false);
  });

  it('requires at least one import row', () => {
    expect(EventImportSchema.safeParse({ rows: [] }).success).toBe(false);
    expect(EventImportSchema.safeParse({ rows: [validEventInput] }).success).toBe(true);
  });
});

describe('FacultyPermissionsSchema', () => {
  it('accepts known permission keys only', () => {
    expect(FacultyPermissionsSchema.safeParse({ permissions: ['events.view.own', 'events.publish'] }).success).toBe(true);
    expect(FacultyPermissionsSchema.safeParse({ permissions: ['events.view.all', 'events.approve'] }).success).toBe(true);
    expect(FacultyPermissionsSchema.safeParse({ permissions: ['events.everything'] }).success).toBe(false);
    expect(FacultyPermissionsSchema.safeParse({ permissions: ['events.view'] }).success).toBe(false);
  });
});

describe('DecisionSchema', () => {
  it('rejects a rejection without comment', () => {
    const result = DecisionSchema.safeParse({
      requestType: 'event',
      requestId: '123e4567-e89b-12d3-a456-426614174000',
      decision: 'rejected',
      comment: '',
      expectedVersion: 1,
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174001'
    });
    expect(result.success).toBe(false);
  });

  it('accepts a rejection with adequate comment', () => {
    const result = DecisionSchema.safeParse({
      requestType: 'event',
      requestId: '123e4567-e89b-12d3-a456-426614174000',
      decision: 'rejected',
      comment: 'Event conflicts with final exams',
      expectedVersion: 1,
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174001'
    });
    expect(result.success).toBe(true);
  });

  it('accepts approval without comment', () => {
    const result = DecisionSchema.safeParse({
      requestType: 'event',
      requestId: '123e4567-e89b-12d3-a456-426614174000',
      decision: 'approved',
      expectedVersion: 1,
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174001'
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid request type', () => {
    const result = DecisionSchema.safeParse({
      requestType: 'invalid',
      requestId: '123e4567-e89b-12d3-a456-426614174000',
      decision: 'approved',
      expectedVersion: 1,
      idempotencyKey: '123e4567-e89b-12d3-a456-426614174001'
    });
    expect(result.success).toBe(false);
  });
});

describe('PaginationQuerySchema', () => {
  it('defaults limit to 50', () => {
    const result = PaginationQuerySchema.parse({});
    expect(result.limit).toBe(50);
  });

  it('caps limit at 100', () => {
    const result = PaginationQuerySchema.parse({ limit: '100' });
    expect(result.limit).toBe(100);
  });

  it('rejects limit above 100', () => {
    const result = PaginationQuerySchema.safeParse({ limit: '500' });
    expect(result.success).toBe(false);
  });

  it('rejects negative limit', () => {
    const result = PaginationQuerySchema.safeParse({ limit: '-1' });
    expect(result.success).toBe(false);
  });
});

describe('LoginSchema', () => {
  const captcha = { captchaId: 'abc123', captchaAnswer: '42' };

  it('accepts a valid login with captcha', () => {
    const result = LoginSchema.safeParse({ email: 'user@ciie.edu.in', password: 'password123', ...captcha });
    expect(result.success).toBe(true);
  });

  it('rejects invalid email', () => {
    const result = LoginSchema.safeParse({ email: 'not-email', password: 'password123', ...captcha });
    expect(result.success).toBe(false);
  });

  it('rejects short password', () => {
    const result = LoginSchema.safeParse({ email: 'user@ciie.edu.in', password: 'short', ...captcha });
    expect(result.success).toBe(false);
  });

  it('requires a captcha answer', () => {
    const result = LoginSchema.safeParse({ email: 'user@ciie.edu.in', password: 'password123', captchaId: 'abc123', captchaAnswer: '' });
    expect(result.success).toBe(false);
  });
});

describe('CreateFacultySchema', () => {
  it('accepts valid payload', () => {
    const result = CreateFacultySchema.safeParse({
      email: 'new.prof@ciie.edu.in',
      name: 'Dr. New Professor',
      dept: 'Mechanical Engineering',
      designation: 'associate_professor',
      initialPassword: 'TempPass123!'
    });
    expect(result.success).toBe(true);
  });

  it('accepts custom designation text and rejects a one-letter value', () => {
    const result = CreateFacultySchema.safeParse({
      email: 'new.prof@ciie.edu.in',
      name: 'Dr. New Professor',
      dept: 'Mechanical Engineering',
      designation: 'Research Lead',
      initialPassword: 'TempPass123!'
    });
    expect(result.success).toBe(true);
    expect(CreateFacultySchema.safeParse({ email: 'a@b.in', name: 'Dr. X', dept: 'CSE', designation: 'x', initialPassword: 'TempPass123!' }).success).toBe(false);
  });
});

describe('CreateStudentSchema', () => {
  it('accepts a valid student payload', () => {
    const result = CreateStudentSchema.safeParse({
      email: 'new.student@kluniversity.in',
      name: 'New Student',
      dept: 'CSE',
      studentId: '2300099999',
      year: 'Y23',
      phone: '9876543210'
    });
    expect(result.success).toBe(true);
  });

  it('requires student ID and a valid year', () => {
    expect(CreateStudentSchema.safeParse({ email: 'a@b.in', name: 'AB', dept: 'CSE', studentId: '', year: 'Y23' }).success).toBe(false);
    expect(CreateStudentSchema.safeParse({ email: 'a@b.in', name: 'AB', dept: 'CSE', studentId: '123', year: 'Y26' }).success).toBe(false);
  });
});

describe('year and phone rules', () => {
  it('accepts only Y23, Y24, Y25', () => {
    expect(yearField.safeParse('Y24').success).toBe(true);
    expect(yearField.safeParse('3rd year').success).toBe(false);
    expect(yearField.safeParse('Y26').success).toBe(false);
  });
  it('accepts only 10 digit phone numbers', () => {
    expect(phoneField.safeParse('9876543210').success).toBe(true);
    expect(phoneField.safeParse('+919876543210').success).toBe(false);
    expect(phoneField.safeParse('98765 4321').success).toBe(false);
  });
});
