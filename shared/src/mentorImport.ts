import { ELIGIBLE_BATCHES, type EligibleBatch } from './mentor';

// Pure planner for the Excel/CSV mentor-mapping import. It reads no database and
// writes nothing: the browser previews its output, and the Worker re-runs it on
// the same rows before applying. Both sides therefore agree on every decision.

export const IMPORT_FIELDS = [
  'studentId',
  'studentName',
  'batch',
  'section',
  'team',
  'mentorName',
  'mentorEmail',
  'mentorEmpId'
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  studentId: 'Student registration ID',
  studentName: 'Student name',
  batch: 'Academic batch (Y23/Y24/Y25)',
  section: 'Section',
  team: 'Team name',
  mentorName: 'Mentor name',
  mentorEmail: 'Mentor email',
  mentorEmpId: 'Mentor faculty ID'
};

const ALIASES: Record<ImportField, string[]> = {
  studentId: ['registrationid', 'regid', 'registrationno', 'registrationnumber', 'regno', 'studentid', 'rollno', 'rollnumber', 'enrollmentid'],
  studentName: ['studentname', 'name', 'student', 'fullname'],
  batch: ['batch', 'academicbatch', 'batchyear', 'year'],
  section: ['section', 'sec', 'class'],
  team: ['teamname', 'team', 'group', 'project'],
  mentorName: ['mentorname', 'mentor', 'facultyname', 'counsellor', 'counselor', 'guide'],
  mentorEmail: ['mentoremail', 'facultyemail', 'mentorsemail'],
  mentorEmpId: ['mentorempid', 'mentorfacultyid', 'facultyid', 'empid', 'employeeid', 'mentorid']
};

export function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Suggests which file column feeds each field. Unmatched fields stay null for the admin to choose. */
export function detectColumns(headers: string[]): Record<ImportField, string | null> {
  const byNorm = new Map<string, string>();
  for (const h of headers) {
    const key = normalizeHeader(h);
    if (key && !byNorm.has(key)) byNorm.set(key, h);
  }
  const out = {} as Record<ImportField, string | null>;
  for (const field of IMPORT_FIELDS) {
    out[field] = null;
    for (const alias of ALIASES[field]) {
      const hit = byNorm.get(alias);
      if (hit !== undefined) {
        out[field] = hit;
        break;
      }
    }
  }
  return out;
}

export interface ImportRow {
  /** 1-based row number in the source sheet, for the error report. */
  row: number;
  studentId: string;
  studentName?: string;
  batch?: string;
  section?: string;
  team?: string;
  mentorName?: string;
  mentorEmail?: string;
  mentorEmpId?: string;
}

export type ImportMode = 'add' | 'update' | 'replace';

export interface PlanStudent {
  id: string;
  name: string;
  registrationId: string;
  batch: EligibleBatch;
}

export interface PlanMentor {
  id: string;
  name: string;
  email: string | null;
  empId: string | null;
}

export interface PlanMapping {
  id: string;
  studentId: string;
  mentorId: string;
  batch: EligibleBatch | null;
  registrationId: string;
}

export interface PlanInput {
  rows: ImportRow[];
  mode: ImportMode;
  replaceBatches: EligibleBatch[];
  students: PlanStudent[];
  mentors: PlanMentor[];
  mappings: PlanMapping[];
}

export type RowStatus =
  | 'new'
  | 'reassign'
  | 'unchanged'
  | 'kept'
  | 'pending'
  | 'duplicate'
  | 'removed'
  | 'unmatched-mentor'
  | 'ambiguous-mentor'
  | 'invalid'
  | 'conflict';

export const FAILED_STATUSES: readonly RowStatus[] = ['unmatched-mentor', 'ambiguous-mentor', 'invalid', 'conflict'];
export const WRITE_STATUSES: readonly RowStatus[] = ['new', 'reassign', 'pending', 'removed'];

export interface PlannedRow {
  row: number;
  status: RowStatus;
  message: string;
  registrationId: string;
  studentName: string;
  batch: EligibleBatch | null;
  mentorName: string;
  warning?: string;
}

export interface ImportPlan {
  rows: PlannedRow[];
  summary: {
    totalRecords: number;
    mapped: number;
    updated: number;
    unchanged: number;
    pendingRegistrations: number;
    unmatchedMentors: number;
    duplicates: number;
    removed: number;
    failed: number;
    byBatch: Record<EligibleBatch, { mapped: number; updated: number; unchanged: number; pending: number }>;
  };
  writes: {
    creates: Array<{ studentId: string; mentorId: string; batch: EligibleBatch; row: number }>;
    reassigns: Array<{ studentId: string; mentorId: string; batch: EligibleBatch; row: number; oldMappingId: string; oldMentorId: string }>;
    removals: Array<{ studentId: string; mentorId: string; batch: EligibleBatch | null; mappingId: string }>;
    pending: Array<{ registrationId: string; mentorId: string; batch: EligibleBatch; studentName: string; row: number }>;
  };
}

const REG_PATTERN = /^(23|24|25)[A-Z0-9]{5,}$/;
// Spreadsheet formula injection: cells starting with these characters are refused.
const FORMULA_START = /^[=@+\-]/;

export function normalizeRegistrationId(value: string | null | undefined): string {
  return (value || '').toString().trim().toUpperCase().replace(/\s+/g, '');
}

export function normalizeBatchValue(value: string | null | undefined): EligibleBatch | null {
  const text = (value || '').toString().trim().toUpperCase().replace(/\s+/g, '');
  const match = text.match(/^(?:Y|20|BATCH)?(23|24|25)$/);
  if (!match) return null;
  return `Y${match[1]}` as EligibleBatch;
}

function normText(value: string | null | undefined): string {
  return (value || '').toString().trim().toLowerCase().replace(/\s+/g, ' ');
}

function hasFormula(row: ImportRow): string | null {
  for (const [key, value] of Object.entries(row)) {
    if (key === 'row' || typeof value !== 'string') continue;
    if (FORMULA_START.test(value.trim()) && !/^[+-]?\d+(\.\d+)?$/.test(value.trim())) return key;
  }
  return null;
}

/** Plans every row without touching the database. */
export function planMentorImport(input: PlanInput): ImportPlan {
  const { mode, replaceBatches } = input;
  const studentByReg = new Map(input.students.map((s) => [normalizeRegistrationId(s.registrationId), s]));
  const mentorByEmail = new Map<string, PlanMentor>();
  const mentorByEmp = new Map<string, PlanMentor>();
  const mentorsByName = new Map<string, PlanMentor[]>();
  for (const m of input.mentors) {
    if (m.email) mentorByEmail.set(normText(m.email), m);
    if (m.empId) mentorByEmp.set(normalizeRegistrationId(m.empId), m);
    const key = normText(m.name);
    mentorsByName.set(key, [...(mentorsByName.get(key) || []), m]);
  }
  const mappingByStudent = new Map(input.mappings.map((m) => [m.studentId, m]));

  // Registration IDs repeated in the file: identical mentors are duplicates, differing mentors are conflicts.
  const regCounts = new Map<string, Set<string>>();
  for (const row of input.rows) {
    const reg = normalizeRegistrationId(row.studentId);
    if (!reg) continue;
    const mentorKey = normText(row.mentorEmail) || normalizeRegistrationId(row.mentorEmpId) || normText(row.mentorName);
    regCounts.set(reg, new Set([...(regCounts.get(reg) || []), mentorKey]));
  }

  const summary: ImportPlan['summary'] = {
    totalRecords: input.rows.length,
    mapped: 0,
    updated: 0,
    unchanged: 0,
    pendingRegistrations: 0,
    unmatchedMentors: 0,
    duplicates: 0,
    removed: 0,
    failed: 0,
    byBatch: Object.fromEntries(
      ELIGIBLE_BATCHES.map((b) => [b, { mapped: 0, updated: 0, unchanged: 0, pending: 0 }])
    ) as ImportPlan['summary']['byBatch']
  };
  const writes: ImportPlan['writes'] = { creates: [], reassigns: [], removals: [], pending: [] };
  const rows: PlannedRow[] = [];
  const seenReg = new Set<string>();
  const referencedStudents = new Set<string>();
  const studentById = new Map(input.students.map((s) => [s.id, s]));
  const regsInFile = new Set(input.rows.map((r) => normalizeRegistrationId(r.studentId)).filter(Boolean));

  for (const row of input.rows) {
    const reg = normalizeRegistrationId(row.studentId);
    const base = {
      row: row.row,
      registrationId: reg,
      studentName: (row.studentName || '').trim(),
      batch: null as EligibleBatch | null,
      mentorName: (row.mentorName || row.mentorEmail || row.mentorEmpId || '').trim()
    };
    const push = (status: RowStatus, message: string, extra: Partial<PlannedRow> = {}) => {
      rows.push({ ...base, status, message, ...extra });
    };

    if (!reg) {
      push('invalid', 'Registration ID is required.');
      continue;
    }
    const formulaField = hasFormula(row);
    if (formulaField) {
      push('invalid', `The ${IMPORT_FIELD_LABELS[formulaField as ImportField] || formulaField} cell holds a formula, which is not allowed.`);
      continue;
    }
    const rowBatch = row.batch ? normalizeBatchValue(row.batch) : null;
    if (row.batch && !rowBatch) {
      push('invalid', `Batch "${row.batch}" is not Y23, Y24 or Y25.`);
      continue;
    }

    const regMentors = regCounts.get(reg)!;
    if (regMentors.size > 1) {
      push('conflict', 'This registration ID appears more than once with different mentors. Correct the file.');
      continue;
    }
    if (seenReg.has(reg)) {
      push('duplicate', 'Repeated row with the same mentor. Only the first row is used.');
      continue;
    }
    seenReg.add(reg);

    // Resolve mentor: email, then faculty ID, then unambiguous name.
    let mentor: PlanMentor | undefined;
    let mentorProblem: { status: 'unmatched-mentor' | 'ambiguous-mentor'; message: string } | null = null;
    if (row.mentorEmail) {
      mentor = mentorByEmail.get(normText(row.mentorEmail));
      if (!mentor) mentorProblem = { status: 'unmatched-mentor', message: `No active faculty with email ${row.mentorEmail}.` };
    } else if (row.mentorEmpId) {
      mentor = mentorByEmp.get(normalizeRegistrationId(row.mentorEmpId));
      if (!mentor) mentorProblem = { status: 'unmatched-mentor', message: `No active faculty with faculty ID ${row.mentorEmpId}.` };
    } else if (row.mentorName) {
      const hits = mentorsByName.get(normText(row.mentorName)) || [];
      if (hits.length === 1) mentor = hits[0];
      else if (hits.length > 1) mentorProblem = { status: 'ambiguous-mentor', message: `Several faculty are named "${row.mentorName}". Add their email.` };
      else mentorProblem = { status: 'unmatched-mentor', message: `No active faculty named "${row.mentorName}".` };
    } else {
      mentorProblem = { status: 'unmatched-mentor', message: 'No mentor is given for this student.' };
    }

    const student = studentByReg.get(reg);
    if (!student) {
      // Not registered yet: store as pending against the verified registration ID.
      const batch = rowBatch || (REG_PATTERN.test(reg) ? (`Y${reg.slice(0, 2)}` as EligibleBatch) : null);
      if (!REG_PATTERN.test(reg) || !batch) {
        push('invalid', 'Not a valid Y23/Y24/Y25 registration ID.');
        continue;
      }
      if (mentorProblem || !mentor) {
        push(mentorProblem?.status || 'unmatched-mentor', mentorProblem?.message || 'No mentor.');
        continue;
      }
      base.batch = batch;
      push('pending', 'Student has not registered yet. The mapping activates when the account is created.', { batch, mentorName: mentor.name });
      writes.pending.push({ registrationId: reg, mentorId: mentor.id, batch, studentName: base.studentName, row: row.row });
      summary.pendingRegistrations += 1;
      summary.byBatch[batch].pending += 1;
      continue;
    }

    base.batch = student.batch;
    referencedStudents.add(student.id);
    if (rowBatch && rowBatch !== student.batch) {
      push('invalid', `Registration ID belongs to ${student.batch}, but the file says ${rowBatch}.`, { batch: student.batch });
      continue;
    }
    if (mentorProblem || !mentor) {
      push(mentorProblem?.status || 'unmatched-mentor', mentorProblem?.message || 'No mentor.', { batch: student.batch });
      continue;
    }

    const warning = base.studentName && normText(base.studentName) !== normText(student.name) ? `Name in file differs from the portal (${student.name}). Matched by registration ID.` : undefined;
    const current = mappingByStudent.get(student.id);
    const bucketBatch = student.batch;
    // Replace only touches explicitly chosen batches. Other batches keep add semantics.
    const effectiveMode: ImportMode = mode === 'replace' && !replaceBatches.includes(bucketBatch) ? 'add' : mode;

    if (current && current.mentorId === mentor.id) {
      push('unchanged', 'Mentor already assigned.', { batch: bucketBatch, mentorName: mentor.name, warning });
      summary.unchanged += 1;
      summary.byBatch[bucketBatch].unchanged += 1;
      continue;
    }
    if (!current) {
      push('new', 'New mapping.', { batch: bucketBatch, mentorName: mentor.name, warning });
      writes.creates.push({ studentId: student.id, mentorId: mentor.id, batch: bucketBatch, row: row.row });
      summary.mapped += 1;
      summary.byBatch[bucketBatch].mapped += 1;
      continue;
    }
    if (effectiveMode === 'add') {
      push('kept', 'Existing mapping kept (add mode never reassigns).', { batch: bucketBatch, mentorName: mentor.name, warning });
      summary.unchanged += 1;
      summary.byBatch[bucketBatch].unchanged += 1;
      continue;
    }
    push('reassign', 'Reassigned. The previous mentor loses access immediately.', { batch: bucketBatch, mentorName: mentor.name, warning });
    writes.reassigns.push({ studentId: student.id, mentorId: mentor.id, batch: bucketBatch, row: row.row, oldMappingId: current.id, oldMentorId: current.mentorId });
    summary.updated += 1;
    summary.byBatch[bucketBatch].updated += 1;
  }

  // Replace mode: active mappings in the chosen batches that the file does not mention are ended, never silently deleted.
  if (mode === 'replace') {
    for (const m of input.mappings) {
      if (!m.batch || !replaceBatches.includes(m.batch)) continue;
      if (referencedStudents.has(m.studentId)) continue;
      const student = studentById.get(m.studentId);
      // A row in the file that failed validation still protects its student from removal.
      if (regsInFile.has(normalizeRegistrationId(m.registrationId))) continue;
      writes.removals.push({ studentId: m.studentId, mentorId: m.mentorId, batch: m.batch, mappingId: m.id });
      rows.push({
        row: 0,
        status: 'removed',
        message: 'Not in the file. The mapping for this batch is ended (kept in history).',
        registrationId: m.registrationId,
        studentName: student?.name || '',
        batch: m.batch,
        mentorName: ''
      });
      summary.removed += 1;
    }
  }

  for (const r of rows) {
    if (FAILED_STATUSES.includes(r.status)) {
      summary.failed += 1;
      if (r.status === 'unmatched-mentor' || r.status === 'ambiguous-mentor') summary.unmatchedMentors += 1;
    }
    if (r.status === 'duplicate') summary.duplicates += 1;
  }
  summary.failed = rows.filter((r) => FAILED_STATUSES.includes(r.status)).length;

  return { rows, summary, writes };
}
