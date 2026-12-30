import { describe, it, expect } from 'vitest';
import { detectColumns, planMentorImport, normalizeBatchValue, type PlanInput, type ImportRow } from '../shared/src/mentorImport';

const students = [
  { id: 'a', name: 'Asha', registrationId: '23CSE001', batch: 'Y23' as const },
  { id: 'b', name: 'Bala', registrationId: '24CSE002', batch: 'Y24' as const },
  { id: 'c', name: 'Chitra', registrationId: '25CSE003', batch: 'Y25' as const }
];
const mentors = [
  { id: 'm1', name: 'Dr Rao', email: 'rao@kl.edu', empId: 'F100' },
  { id: 'm2', name: 'Dr Iyer', email: 'iyer@kl.edu', empId: 'F200' },
  { id: 'm3', name: 'Asha Kumar', email: 'k1@kl.edu', empId: 'F300' },
  { id: 'm4', name: 'Asha Kumar', email: 'k2@kl.edu', empId: 'F301' }
];
const base = (over: Partial<PlanInput> = {}): PlanInput => ({
  rows: [],
  mode: 'update',
  replaceBatches: [],
  students,
  mentors,
  mappings: [],
  ...over
});
const row = (n: number, over: Partial<ImportRow>): ImportRow => ({ row: n, studentId: '', mentorEmail: 'rao@kl.edu', ...over });
const statusOf = (plan: ReturnType<typeof planMentorImport>, n: number) => plan.rows.find((r) => r.row === n)?.status;

describe('column detection', () => {
  it('maps common header spellings and leaves unknown fields empty', () => {
    const map = detectColumns(['Reg. No', 'Student Name', 'Academic Batch', 'Faculty Email', 'Something else']);
    expect(map.studentId).toBe('Reg. No');
    expect(map.studentName).toBe('Student Name');
    expect(map.batch).toBe('Academic Batch');
    expect(map.mentorEmail).toBe('Faculty Email');
    expect(map.team).toBeNull();
    expect(map.mentorEmpId).toBeNull();
  });
});

describe('batch values', () => {
  it('accepts Y23, 2023 and 23, and rejects anything else', () => {
    expect(normalizeBatchValue('y23')).toBe('Y23');
    expect(normalizeBatchValue('2024')).toBe('Y24');
    expect(normalizeBatchValue('25')).toBe('Y25');
    expect(normalizeBatchValue('Y26')).toBeNull();
  });
});

describe('planMentorImport', () => {
  it('creates new mappings and reports unchanged ones', () => {
    const plan = planMentorImport(
      base({
        rows: [row(1, { studentId: '23cse001' }), row(2, { studentId: '24CSE002', mentorEmail: 'iyer@kl.edu' })],
        mappings: [{ id: 'x', studentId: 'b', mentorId: 'm2', batch: 'Y24', registrationId: '24CSE002' }]
      })
    );
    expect(statusOf(plan, 1)).toBe('new');
    expect(statusOf(plan, 2)).toBe('unchanged');
    expect(plan.writes.creates).toEqual([{ studentId: 'a', mentorId: 'm1', batch: 'Y23', row: 1 }]);
    expect(plan.summary.mapped).toBe(1);
    expect(plan.summary.unchanged).toBe(1);
  });

  it('never reassigns in add mode, and reassigns in update mode', () => {
    const mappings = [{ id: 'old', studentId: 'a', mentorId: 'm2', batch: 'Y23' as const, registrationId: '23CSE001' }];
    const add = planMentorImport(base({ mode: 'add', rows: [row(1, { studentId: '23CSE001' })], mappings }));
    expect(statusOf(add, 1)).toBe('kept');
    expect(add.writes.reassigns).toHaveLength(0);

    const update = planMentorImport(base({ mode: 'update', rows: [row(1, { studentId: '23CSE001' })], mappings }));
    expect(statusOf(update, 1)).toBe('reassign');
    expect(update.writes.reassigns[0]).toMatchObject({ studentId: 'a', mentorId: 'm1', oldMappingId: 'old', oldMentorId: 'm2' });
  });

  it('stores unregistered students as pending against a valid registration ID', () => {
    const plan = planMentorImport(base({ rows: [row(1, { studentId: '25CSE999' })] }));
    expect(statusOf(plan, 1)).toBe('pending');
    expect(plan.writes.pending[0]).toMatchObject({ registrationId: '25CSE999', mentorId: 'm1', batch: 'Y25' });
    expect(plan.summary.pendingRegistrations).toBe(1);
  });

  it('rejects registration IDs outside Y23/Y24/Y25', () => {
    const plan = planMentorImport(base({ rows: [row(1, { studentId: 'XYZ123' })] }));
    expect(statusOf(plan, 1)).toBe('invalid');
  });

  it('flags unknown mentors and ambiguous mentor names', () => {
    const plan = planMentorImport(
      base({
        rows: [
          row(1, { studentId: '23CSE001', mentorEmail: 'nobody@kl.edu' }),
          row(2, { studentId: '24CSE002', mentorEmail: '', mentorName: 'Asha Kumar' })
        ]
      })
    );
    expect(statusOf(plan, 1)).toBe('unmatched-mentor');
    expect(statusOf(plan, 2)).toBe('ambiguous-mentor');
    expect(plan.summary.unmatchedMentors).toBe(2);
    expect(plan.summary.failed).toBe(2);
  });

  it('resolves an unambiguous mentor by name and by faculty ID', () => {
    const plan = planMentorImport(
      base({
        rows: [
          row(1, { studentId: '23CSE001', mentorEmail: '', mentorName: 'dr  rao' }),
          row(2, { studentId: '24CSE002', mentorEmail: '', mentorEmpId: 'F200' })
        ]
      })
    );
    expect(statusOf(plan, 1)).toBe('new');
    expect(statusOf(plan, 2)).toBe('new');
  });

  it('marks repeated registration IDs with the same mentor as duplicates and different mentors as conflicts', () => {
    const plan = planMentorImport(
      base({
        rows: [
          row(1, { studentId: '23CSE001' }),
          row(2, { studentId: '23CSE001' }),
          row(3, { studentId: '24CSE002', mentorEmail: 'rao@kl.edu' }),
          row(4, { studentId: '24CSE002', mentorEmail: 'iyer@kl.edu' })
        ]
      })
    );
    expect(statusOf(plan, 1)).toBe('new');
    expect(statusOf(plan, 2)).toBe('duplicate');
    expect(statusOf(plan, 3)).toBe('conflict');
    expect(statusOf(plan, 4)).toBe('conflict');
    expect(plan.summary.duplicates).toBe(1);
  });

  it('refuses rows whose batch column disagrees with the registration ID', () => {
    const plan = planMentorImport(base({ rows: [row(1, { studentId: '23CSE001', batch: 'Y24' })] }));
    expect(statusOf(plan, 1)).toBe('invalid');
  });

  it('refuses spreadsheet formulas', () => {
    const plan = planMentorImport(base({ rows: [row(1, { studentId: '23CSE001', studentName: '=HYPERLINK("x")' })] }));
    expect(statusOf(plan, 1)).toBe('invalid');
    expect(plan.writes.creates).toHaveLength(0);
  });

  it('warns, but does not fail, when the file name differs from the portal name', () => {
    const plan = planMentorImport(base({ rows: [row(1, { studentId: '23CSE001', studentName: 'Asha K' })] }));
    expect(statusOf(plan, 1)).toBe('new');
    expect(plan.rows[0].warning).toContain('differs');
  });

  it('replace mode ends mappings in selected batches that the file omits, and leaves other batches alone', () => {
    const mappings = [
      { id: 'ma', studentId: 'a', mentorId: 'm2', batch: 'Y23' as const, registrationId: '23CSE001' },
      { id: 'mb', studentId: 'b', mentorId: 'm2', batch: 'Y24' as const, registrationId: '24CSE002' }
    ];
    const plan = planMentorImport(
      base({ mode: 'replace', replaceBatches: ['Y23'], rows: [row(1, { studentId: '24CSE002', mentorEmail: 'rao@kl.edu' })], mappings })
    );
    expect(plan.writes.removals.map((r) => r.mappingId)).toEqual(['ma']);
    expect(statusOf(plan, 1)).toBe('kept');

    const plan2 = planMentorImport(base({ mode: 'replace', replaceBatches: ['Y23'], rows: [row(1, { studentId: '24CSE002' })], mappings }));
    expect(plan2.writes.removals.map((r) => r.mappingId)).toEqual(['ma']);
    expect(plan2.rows.find((r) => r.status === 'removed')?.batch).toBe('Y23');
  });

  it('replace mode keeps a student whose file row failed validation', () => {
    const mappings = [{ id: 'ma', studentId: 'a', mentorId: 'm2', batch: 'Y23' as const, registrationId: '23CSE001' }];
    const plan = planMentorImport(
      base({ mode: 'replace', replaceBatches: ['Y23'], rows: [row(1, { studentId: '23CSE001', mentorEmail: 'nobody@kl.edu' })], mappings })
    );
    expect(plan.writes.removals).toEqual([]);
  });
});
