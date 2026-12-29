import { describe, it, expect } from 'vitest';
import {
  resolveEligibleBatch,
  isPrimaryAdmin,
  participationBucket,
  eventKey,
  weekStart,
  weekEnd,
  monthKey,
  weekLabel,
  thisWeekRange,
  thisMonthRange,
  istDateString,
  buildParticipationRecords,
  filterParticipationRecords,
  buildParticipationAnalytics,
  buildReportRows,
  isEligibleBatchValue,
  type RawRequestRef,
  type StudentRef
} from '../shared/src/mentor';
import { MentorImportSchema, AssignMentorSchema, ReportKindSchema } from '../shared/src/schemas';

const student = (id: string, overrides: Partial<StudentRef> = {}): StudentRef => ({
  id,
  name: `Student ${id}`,
  student_id: `23000${id}`,
  year: 'Y23',
  dept: 'AI',
  status: 'active',
  ...overrides
});

const request = (id: string, studentId: string, overrides: Partial<RawRequestRef> = {}): RawRequestRef => ({
  id,
  student_id: studentId,
  event_name: 'Hackathon 2027',
  event_category: 'Hackathon',
  start_date: '2027-01-05',
  end_date: '2027-01-06',
  venue: 'KL University',
  purpose: 'Learn and compete',
  status: 'Completed',
  created_at: '2027-01-01T10:00:00Z',
  updated_at: '2027-01-10T10:00:00Z',
  completed_at: '2027-01-10T10:00:00Z',
  deleted_at: null,
  ...overrides
});

describe('Eligible batches (Y23, Y24, Y25 only)', () => {
  it('uses the verified profile year first', () => {
    expect(resolveEligibleBatch('Y23', '99999')).toBe('Y23');
    expect(resolveEligibleBatch('y24', null)).toBe('Y24');
    expect(resolveEligibleBatch('Y25', '2300000000')).toBe('Y25');
  });

  it('does not override a verified year outside the three batches', () => {
    expect(resolveEligibleBatch('Y22', '2300032994')).toBeNull();
    expect(resolveEligibleBatch('Y26', '2500032994')).toBeNull();
  });

  it('falls back to the registration-ID format when the year is empty', () => {
    expect(resolveEligibleBatch('', '2300032994')).toBe('Y23');
    expect(resolveEligibleBatch(null, '2400030580')).toBe('Y24');
    expect(resolveEligibleBatch('  ', '2500031111')).toBe('Y25');
    expect(resolveEligibleBatch(null, '2200031111')).toBeNull();
    expect(resolveEligibleBatch(null, null)).toBeNull();
  });

  it('recognises only the three eligible batch values', () => {
    expect(isEligibleBatchValue('Y23')).toBe(true);
    expect(isEligibleBatchValue('Y24')).toBe(true);
    expect(isEligibleBatchValue('Y25')).toBe(true);
    expect(isEligibleBatchValue('Y22')).toBe(false);
  });
});

describe('Primary administrator and status buckets', () => {
  it('allows only the primary administrator account', () => {
    expect(isPrimaryAdmin({ id: 'a0000000-0000-0000-0000-000000000001', role: 'admin' })).toBe(true);
    // Secondary administrators are faculty with permissions.
    expect(isPrimaryAdmin({ id: 'b77efe4b-dd79-40ac-a21c-b63bfdc9c3d7', role: 'faculty' })).toBe(false);
    expect(isPrimaryAdmin({ id: 'a0000000-0000-0000-0000-000000000001', role: 'faculty' })).toBe(false);
    expect(isPrimaryAdmin({ id: 'other-admin', role: 'admin' })).toBe(false);
    expect(isPrimaryAdmin(null)).toBe(false);
  });

  it('separates pending, approved and verified completed participation', () => {
    expect(participationBucket('Pending')).toBe('pending');
    expect(participationBucket('Partially Approved')).toBe('pending');
    expect(participationBucket('Approved')).toBe('approved');
    expect(participationBucket('Proof Pending')).toBe('approved');
    expect(participationBucket('Completed')).toBe('verified');
    expect(participationBucket('Rejected')).toBe('rejected');
  });
});

describe('IST calendar helpers', () => {
  it('builds Monday-start weeks and Sunday ends', () => {
    // 2027-01-05 is a Tuesday.
    expect(weekStart('2027-01-05')).toBe('2027-01-04');
    expect(weekEnd('2027-01-05')).toBe('2027-01-10');
    // Sunday belongs to the week that started the Monday before.
    expect(weekStart('2027-01-10')).toBe('2027-01-04');
    expect(weekStart('2027-01-04')).toBe('2027-01-04');
  });

  it('formats week labels and month keys', () => {
    expect(monthKey('2027-01-05')).toBe('2027-01');
    expect(weekLabel('2027-01-04')).toContain('04 Jan');
    expect(weekLabel('2027-01-04')).toContain('10 Jan');
  });

  it('calculates today and quick ranges in India time', () => {
    // 2026-12-31T20:00Z is 2027-01-01 01:30 IST.
    expect(istDateString(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01-01');
    const week = thisWeekRange(new Date('2027-01-05T06:00:00Z'));
    expect(week).toEqual({ from: '2027-01-04', to: '2027-01-10' });
    const month = thisMonthRange(new Date('2027-01-05T06:00:00Z'));
    expect(month).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    const feb = thisMonthRange(new Date('2027-02-10T06:00:00Z'));
    expect(feb).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });
});

describe('Participation records and duplicate avoidance', () => {
  const students = new Map<string, StudentRef>([
    ['s1', student('s1', { name: 'Asha', student_id: '2300032994', year: 'Y23' })],
    ['s2', student('s2', { name: 'Bala', student_id: '2400030580', year: 'Y24' })],
    ['s3', student('s3', { name: 'Chitra', student_id: '2500031111', year: 'Y25' })],
    ['s4', student('s4', { name: 'Old Student', student_id: '2200031111', year: 'Y22' })]
  ]);

  it('uses event name and dates as the event identity', () => {
    expect(eventKey(' Hackathon   2027 ', '2027-01-05', '2027-01-06')).toBe('hackathon 2027|2027-01-05|2027-01-06');
  });

  it('counts a student once per event even with two requests', () => {
    const records = buildParticipationRecords(
      [
        request('r1', 's1', { status: 'Approved' }),
        request('r2', 's1', { status: 'Completed' })
      ],
      students,
      new Map()
    );
    expect(records).toHaveLength(1);
    expect(records[0].bucket).toBe('verified');
    expect(records[0].requestIds.sort()).toEqual(['r1', 'r2']);
  });

  it('excludes deleted requests and students outside Y23/Y24/Y25', () => {
    const records = buildParticipationRecords(
      [
        request('r1', 's1'),
        request('r2', 's1', { deleted_at: '2027-01-02T00:00:00Z' }),
        request('r3', 's4')
      ],
      students,
      new Map()
    );
    expect(records).toHaveLength(1);
    expect(records[0].studentId).toBe('s1');
  });

  it('adds the current mentor name and marks unassigned students', () => {
    const records = buildParticipationRecords(
      [request('r1', 's1'), request('r2', 's2')],
      students,
      new Map([['s1', { id: 'm1', name: 'Prof. Mentor' }]])
    );
    expect(records.find((r) => r.studentId === 's1')?.mentorName).toBe('Prof. Mentor');
    expect(records.find((r) => r.studentId === 's2')?.mentorName).toBe('Unassigned');
    expect(records.find((r) => r.studentId === 's2')?.mentorId).toBeNull();
  });
});

describe('Analytics aggregation and filters', () => {
  const students = new Map<string, StudentRef>([
    ['s1', student('s1', { name: 'Asha', student_id: '2300032994', year: 'Y23' })],
    ['s2', student('s2', { name: 'Bala', student_id: '2400030580', year: 'Y24' })],
    ['s3', student('s3', { name: 'Chitra', student_id: '2500031111', year: 'Y25' })]
  ]);
  const requests: RawRequestRef[] = [
    request('r1', 's1', { start_date: '2027-01-05', end_date: '2027-01-05', status: 'Completed', completed_at: '2027-01-06T10:00:00Z' }),
    request('r2', 's2', { start_date: '2027-01-05', end_date: '2027-01-05', status: 'Approved' }),
    request('r3', 's3', { start_date: '2027-02-10', end_date: '2027-02-10', status: 'Pending', event_name: 'Workshop', event_category: 'Workshop' }),
    request('r4', 's1', { start_date: '2027-02-10', end_date: '2027-02-10', status: 'Rejected', event_name: 'Workshop', event_category: 'Workshop' })
  ];
  const records = buildParticipationRecords(
    requests,
    students,
    new Map([
      ['s1', { id: 'm1', name: 'Prof. One' }],
      ['s2', { id: 'm1', name: 'Prof. One' }],
      ['s3', { id: 'm2', name: 'Prof. Two' }]
    ])
  );

  it('computes totals and separates approved, pending and verified', () => {
    const a = buildParticipationAnalytics(records);
    expect(a.summary.totalRecords).toBe(4);
    expect(a.summary.totalParticipations).toBe(3); // rejected excluded
    expect(a.summary.uniqueStudents).toBe(1); // verified only
    expect(a.summary.verifiedUniqueStudents).toBe(1);
    expect(a.summary.eventsAttended).toBe(1);
    expect(a.summary.eventsRequested).toBe(2);
    expect(a.summary.pending).toBe(1);
    expect(a.summary.approved).toBe(1);
    expect(a.summary.verified).toBe(1);
    expect(a.summary.rejected).toBe(1);
  });

  it('gives per-event Y23, Y24 and Y25 counts', () => {
    const a = buildParticipationAnalytics(records);
    const hackathon = a.byEvent.find((e) => e.eventName === 'Hackathon 2027')!;
    expect(hackathon.batches.Y23).toEqual({ students: 1, verified: 1 });
    expect(hackathon.batches.Y24).toEqual({ students: 1, verified: 0 });
    expect(hackathon.batches.Y25).toEqual({ students: 0, verified: 0 });
    expect(hackathon.uniqueStudents).toBe(2);
    expect(hackathon.verifiedStudents).toBe(1);
    expect(hackathon.verified).toBe(1);
    expect(hackathon.approved).toBe(1);
  });

  it('groups trends by IST week and month of the event date', () => {
    const a = buildParticipationAnalytics(records);
    expect(a.weeklyTrend.map((p) => p.start)).toEqual(['2027-01-04', '2027-02-08']);
    expect(a.weeklyTrend[0].verified).toBe(1);
    expect(a.weeklyTrend[0].approved).toBe(1);
    expect(a.monthlyTrend.map((p) => p.key)).toEqual(['2027-01', '2027-02']);
  });

  it('filters by batch, mentor, event, category and date range', () => {
    expect(filterParticipationRecords(records, { batch: 'Y24' })).toHaveLength(1);
    expect(filterParticipationRecords(records, { mentorId: 'm1' })).toHaveLength(3);
    expect(filterParticipationRecords(records, { mentorId: 'unassigned' })).toHaveLength(0);
    expect(filterParticipationRecords(records, { eventKey: eventKey('Workshop', '2027-02-10', '2027-02-10') })).toHaveLength(2);
    expect(filterParticipationRecords(records, { category: 'Hackathon' })).toHaveLength(2);
    expect(filterParticipationRecords(records, { from: '2027-02-01', to: '2027-02-28' })).toHaveLength(2);
    expect(filterParticipationRecords(records, { search: '2500031111' })).toHaveLength(1);
  });

  it('builds mentor-wise statistics with batch distribution', () => {
    const a = buildParticipationAnalytics(records);
    const mentor = a.byMentor.find((m) => m.mentorId === 'm1')!;
    expect(mentor.participations).toBe(2);
    expect(mentor.batches).toEqual({ Y23: 1, Y24: 1, Y25: 0 });
    expect(mentor.verified).toBe(1);
    expect(mentor.approved).toBe(1);
  });

  it('builds all report kinds without throwing and with expected row counts', () => {
    expect(buildReportRows(records, 'complete')).toHaveLength(4);
    expect(buildReportRows(records, 'batch')).toHaveLength(3);
    expect(buildReportRows(records, 'mentor')).toHaveLength(2);
    expect(buildReportRows(records, 'student')).toHaveLength(3);
    expect(buildReportRows(records, 'weekly')).toHaveLength(2);
    expect(buildReportRows(records, 'monthly')).toHaveLength(2);
    expect(buildReportRows(records, 'event')).toHaveLength(2);
    const eventRow = buildReportRows(records, 'event').find((r) => r.Event === 'Hackathon 2027')!;
    expect(eventRow['Y23 students']).toBe(1);
    expect(eventRow['Y24 verified']).toBe(0);
  });
});

describe('Mentor mapping validation schemas', () => {
  it('accepts bulk assignment of many students to one mentor', () => {
    const res = AssignMentorSchema.safeParse({
      mentorId: '123e4567-e89b-12d3-a456-426614174000',
      studentIds: [
        '123e4567-e89b-12d3-a456-426614174001',
        '123e4567-e89b-12d3-a456-426614174002'
      ]
    });
    expect(res.success).toBe(true);
  });

  it('rejects an empty student list and a bad mentor id', () => {
    expect(AssignMentorSchema.safeParse({ mentorId: '123e4567-e89b-12d3-a456-426614174000', studentIds: [] }).success).toBe(false);
    expect(AssignMentorSchema.safeParse({ mentorId: 'not-a-uuid', studentIds: ['123e4567-e89b-12d3-a456-426614174001'] }).success).toBe(false);
  });

  it('validates bulk import rows and report kinds', () => {
    const res = MentorImportSchema.safeParse({
      rows: [{ studentId: '2300032994', mentorEmail: 'MENTOR@kluniversity.in' }]
    });
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.rows[0].mentorEmail).toBe('mentor@kluniversity.in');
    expect(MentorImportSchema.safeParse({ rows: [{ studentId: '', mentorEmail: 'x@y.com' }] }).success).toBe(false);
    expect(ReportKindSchema.safeParse('student').success).toBe(true);
    expect(ReportKindSchema.safeParse('unknown').success).toBe(false);
  });
});
