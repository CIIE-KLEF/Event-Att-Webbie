import { describe, it, expect } from 'vitest';
import {
  buildParticipationRecords,
  buildBatchActivity,
  buildEventRoster,
  type RawRequestRef,
  type StudentRef
} from '../shared/src/mentor';

const students = new Map<string, StudentRef>([
  ['s1', { id: 's1', name: 'Asha', student_id: 'REG001', year: 'Y23', dept: 'CSE', team_name: 'Alpha' }],
  ['s2', { id: 's2', name: 'Bala', student_id: 'REG002', year: 'Y24', dept: 'CSE', team_name: null }],
  ['s3', { id: 's3', name: 'Chitra', student_id: 'REG003', year: 'Y24', dept: 'ECE', team_name: 'Beta' }],
  ['s4', { id: 's4', name: 'Dev', student_id: 'REG004', year: 'Y25', dept: 'ECE', team_name: null }]
]);

const req = (id: string, student: string, status: RawRequestRef['status'], extra: Partial<RawRequestRef> = {}): RawRequestRef => ({
  id,
  student_id: student,
  event_name: 'Hackathon',
  start_date: '2026-12-10',
  end_date: '2026-12-11',
  venue: 'Hall A',
  purpose: 'p',
  status,
  created_at: '2026-12-01T00:00:00Z',
  ...extra
});

const mentors = new Map([['s1', { id: 'm1', name: 'Dr Rao' }]]);

describe('batch activity', () => {
  const records = buildParticipationRecords(
    [
      req('r1', 's1', 'Completed' as RawRequestRef['status']),
      req('r2', 's2', 'Completed' as RawRequestRef['status']),
      req('r3', 's2', 'Pending' as RawRequestRef['status'], { event_name: 'Quiz', start_date: '2026-12-12', end_date: '2026-12-12' }),
      req('r4', 's3', 'Rejected' as RawRequestRef['status'])
    ],
    students,
    mentors
  );

  it('counts unique verified students and verified participations per batch', () => {
    const rows = buildBatchActivity(records, { Y23: 4, Y24: 4, Y25: 4 });
    const y23 = rows.find((r) => r.batch === 'Y23')!;
    const y24 = rows.find((r) => r.batch === 'Y24')!;
    expect(y23.participatingStudents).toBe(1);
    expect(y23.verifiedParticipations).toBe(1);
    expect(y24.participatingStudents).toBe(1);
    expect(y24.verifiedParticipations).toBe(1);
    expect(y23.participationRate).toBe(25);
  });

  it('never shows a rate when the eligible population is unknown', () => {
    const rows = buildBatchActivity(records, { Y23: 0, Y24: 0, Y25: 0 });
    for (const r of rows) {
      expect(r.eligibleStudents).toBeNull();
      expect(r.participationRate).toBeNull();
    }
  });
});

describe('event roster', () => {
  const records = buildParticipationRecords(
    [
      req('r1', 's1', 'Completed' as RawRequestRef['status'], { team_name: 'Gamma' }),
      req('r2', 's2', 'Approved' as RawRequestRef['status']),
      req('r3', 's3', 'Completed' as RawRequestRef['status']),
      req('r4', 's4', 'Rejected' as RawRequestRef['status'])
    ],
    students,
    mentors
  );

  it('groups by batch, then team, using the request team before the profile team', () => {
    const roster = buildEventRoster(records.filter((r) => r.bucket !== 'rejected'));
    const y23 = roster.find((b) => b.batch === 'Y23')!;
    expect(y23.teams.map((t) => t.team)).toEqual(['Gamma']);
    expect(y23.teams[0].mentors).toEqual(['Dr Rao']);
    expect(y23.participating).toBe(1);
  });

  it('puts students without any team under Unassigned, last', () => {
    const roster = buildEventRoster(records);
    const y24 = roster.find((b) => b.batch === 'Y24')!;
    expect(y24.teams.map((t) => t.team)).toEqual(['Beta', 'Unassigned']);
    expect(y24.teams[1].mentors).toEqual([]);
    expect(y24.teams[1].students[0].registrationId).toBe('REG002');
  });

  it('excludes rejected requests from the roster when the caller filters them out', () => {
    const roster = buildEventRoster(records.filter((r) => r.bucket !== 'rejected'));
    const y25 = roster.find((b) => b.batch === 'Y25')!;
    expect(y25.teams).toEqual([]);
  });

  it('orders teams alphabetically with Unassigned last', () => {
    const roster = buildEventRoster(
      buildParticipationRecords(
        [req('a', 's2', 'Completed' as RawRequestRef['status']), req('b', 's3', 'Completed' as RawRequestRef['status'])],
        students,
        new Map()
      )
    );
    const teams = roster.find((b) => b.batch === 'Y24')!.teams.map((t) => t.team);
    expect(teams).toEqual(['Beta', 'Unassigned']);
  });
});
