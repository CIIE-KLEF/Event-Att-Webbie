import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { ImportRowSchema, FacultyDesignationSchema, type ImportRowInput } from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import { encryptSecret } from '../services/secrets';
import { sha256Hex } from '../services/mfa';
import { cleanupOrphanLogin } from '../services/removal';
import type { Env } from '../config';

const importRoutes = new Hono<{ Bindings: Env }>();

const DESIGNATIONS = FacultyDesignationSchema.options;

function normalizeDesignation(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (text === 'professor') return 'professor';
  if (text === 'hod' || text === 'head of department' || text === 'head of dept') return 'hod';
  if (text === 'assistant professor' || text === 'asst professor' || text === 'asst. professor') {
    return 'assistant_professor';
  }
  if (text === 'deputy hod' || text === 'deputy head of department') return 'deputy_hod';
  if (text === 'associate professor' || text === 'assoc professor' || text === 'assoc. professor') {
    return 'associate_professor';
  }
  return null;
}

function temporaryPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const raw = Array.from(bytes, (b) => b.toString(36)).join('').slice(0, 8);
  return `Ciie#${raw}${Math.floor(Math.random() * 90 + 10)}aA`;
}

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same text, same ID after cleanup.
const normId = (value: string | null | undefined) => (value || '').trim().toUpperCase().replace(/\s+/g, '');
const normText = (value: string | null | undefined) => (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const normPhone = (value: string | null | undefined) => (value || '').replace(/\D/g, '');

// Fields used to compare two rows with the same student ID or employee ID.
const STUDENT_COMPARE: Array<{ key: keyof ImportRowInput; label: string }> = [
  { key: 'name', label: 'name' },
  { key: 'email', label: 'email' },
  { key: 'dept', label: 'branch' },
  { key: 'year', label: 'year' },
  { key: 'programType', label: 'program' },
  { key: 'phone', label: 'phone' },
  { key: 'teamName', label: 'team name' },
  { key: 'counsellor', label: 'counsellor' }
];
const FACULTY_COMPARE: Array<{ key: keyof ImportRowInput; label: string }> = [
  { key: 'name', label: 'name' },
  { key: 'email', label: 'email' },
  { key: 'dept', label: 'branch' },
  { key: 'phone', label: 'phone' },
  { key: 'designation', label: 'designation' }
];

function compareValue(row: ImportRowInput, key: keyof ImportRowInput): string {
  const value = row[key];
  if (typeof value !== 'string') return '';
  if (key === 'year') return value.trim().toUpperCase();
  if (key === 'phone') return normPhone(value);
  return normText(value);
}

// Explain the Worker subrequest limit in plain words.
function friendlyImportError(message: string | undefined, fallback: string): string {
  if (message && /too many subrequests|subrequest/i.test(message)) {
    return 'The server reached its request limit for one batch. Run the import again. Rows already saved are updated, not duplicated.';
  }
  return message || fallback;
}

// The outer body is checked here. Each row is checked on its own below, so one
// bad row is reported with its row number and never blocks the other rows.
const ImportEnvelopeSchema = z.object({
  rows: z
    .array(z.unknown())
    .min(1, 'Add at least one row to import.')
    .max(100, 'Import at most 100 rows at a time.'),
  defaultPassword: z
    .string()
    .min(8, 'The password must have at least 8 characters.')
    .max(72, 'The password must have at most 72 characters.')
    .optional()
});

const validateImportBody = zValidator('json', ImportEnvelopeSchema, (result, c) => {
  if (!result.success) {
    const issue = result.error.issues[0];
    const rowIndex = issue?.path?.[0] === 'rows' && typeof issue.path[1] === 'number' ? issue.path[1] : null;
    const where = rowIndex !== null ? ` (row ${rowIndex + 1})` : '';
    return errorResponse(c, 400, 'VALIDATION_ERROR', `${issue?.message || 'Invalid import data.'}${where}`);
  }
});

interface ImportItem {
  rowNumber: number;
  data: ImportRowInput;
  kind: 'student' | 'faculty';
  skipped: boolean;
}

importRoutes.post(
  '/rows',
  requireAuth,
  requireRole('admin'),
  // Each request carries at most 20 rows. Allow large files.
  rateLimit({ max: 300, windowSeconds: 60 }),
  validateImportBody,
  async (c) => {
    const adminUser = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);
    // No shared default: each new student gets a unique password, shown once to the admin.
    const sharedStudentPassword = body.defaultPassword || null;

    const result = {
      studentsCreated: 0,
      facultyCreated: 0,
      updated: 0,
      duplicates: 0,
      rejected: 0,
      missing: 0,
      needsReview: 0,
      temporaryCredentials: [] as Array<{ email: string; password: string; expiresAt: string }>,
      errors: [] as Array<{ row: number; email: string; message: string; type: string }>
    };

    const classify = (row: ImportRowInput): 'student' | 'faculty' => {
      if (row.kind) return row.kind;
      if (normalizeDesignation(row.designation)) return 'faculty';
      return 'student';
    };

    // Existing people, by email, name, student ID and employee ID.
    const { data: existingProfiles } = await supabase
      .from('profiles')
      .select('id, role, email, name, is_counsellor, designation, student_id, emp_id')
      .order('created_at', { ascending: true });

    const byEmail = new Map<string, any>();
    const byName = new Map<string, any>();
    const byStudentId = new Map<string, any>();
    const byEmpId = new Map<string, any>();
    for (const p of existingProfiles || []) {
      if (p.email) byEmail.set(String(p.email).toLowerCase(), p);
      byName.set(String(p.name || '').trim().toLowerCase(), p);
      if (p.role === 'student' && p.student_id) byStudentId.set(normId(p.student_id), p);
      if (p.role !== 'student' && p.emp_id) byEmpId.set(normId(p.emp_id), p);
    }

    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    // Step 1: check every row on its own. Invalid rows become clear row errors.
    const parsedRows = body.rows.map((raw) => ImportRowSchema.safeParse(raw));
    const items: ImportItem[] = [];
    for (let i = 0; i < parsedRows.length; i += 1) {
      const rowNumber = i + 1;
      const parsed = parsedRows[i];
      if (!parsed.success) {
        const raw = (body.rows[i] ?? {}) as Record<string, unknown>;
        const rawEmail = typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
        result.rejected += 1;
        result.errors.push({
          row: rowNumber,
          email: rawEmail,
          message: parsed.error.issues[0]?.message || 'This row is not valid.',
          type: 'rejected'
        });
        continue;
      }
      const row = parsed.data;
      const email = row.email.trim().toLowerCase();
      if (!row.name || !email) {
        result.rejected += 1;
        result.errors.push({ row: rowNumber, email, message: 'Name and email are required.', type: 'rejected' });
        continue;
      }
      if (!emailRegex.test(email)) {
        result.rejected += 1;
        result.errors.push({ row: rowNumber, email, message: 'The email address is not valid.', type: 'rejected' });
        continue;
      }
      const kind = classify(row);
      if (kind === 'faculty' && !normalizeDesignation(row.designation)) {
        result.rejected += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: 'Faculty designation must be Professor, HOD, Assistant Professor, Deputy HOD or Associate Professor.',
          type: 'rejected'
        });
        continue;
      }
      items.push({ rowNumber, data: row, kind, skipped: false });
    }

    // Step 2: merge or skip rows with the same student ID or employee ID in
    // this batch. Same data in the other fields: merge into the first row.
    // Different data: keep the first row and skip this one.
    const firstById = new Map<string, ImportItem>();
    for (const item of items) {
      const idRaw = item.kind === 'student' ? item.data.studentId : item.data.empId;
      const idKey = normId(idRaw);
      if (!idKey) continue;
      const key = `${item.kind}:${idKey}`;
      const first = firstById.get(key);
      if (!first) {
        firstById.set(key, item);
        continue;
      }
      const idLabel = item.kind === 'student' ? 'Student ID' : 'Employee ID';
      const fields = item.kind === 'student' ? STUDENT_COMPARE : FACULTY_COMPARE;
      const conflicts = fields.filter(({ key: field }) => {
        const a = compareValue(first.data, field);
        const b = compareValue(item.data, field);
        return a !== '' && b !== '' && a !== b;
      });
      item.skipped = true;
      result.duplicates += 1;
      if (conflicts.length > 0) {
        result.errors.push({
          row: item.rowNumber,
          email: item.data.email.trim().toLowerCase(),
          message: `Duplicate ${idLabel} ${idRaw}. Different ${conflicts.map((f) => f.label).join(', ')} from row ${first.rowNumber}. This row was skipped.`,
          type: 'duplicate'
        });
      } else {
        // Fill empty fields of the first row from this row.
        for (const { key: field } of fields) {
          if (compareValue(first.data, field) === '' && compareValue(item.data, field) !== '') {
            (first.data as Record<string, unknown>)[field] = item.data[field];
          }
        }
        result.errors.push({
          row: item.rowNumber,
          email: item.data.email.trim().toLowerCase(),
          message: `Duplicate ${idLabel} ${idRaw} with the same data. Merged into row ${first.rowNumber}.`,
          type: 'duplicate'
        });
      }
    }

    // Duplicate email in this file: the first row is used.
    const seenEmails = new Set<string>();
    for (const item of items) {
      if (item.skipped) continue;
      const email = item.data.email.trim().toLowerCase();
      if (seenEmails.has(email)) {
        item.skipped = true;
        result.duplicates += 1;
        result.errors.push({ row: item.rowNumber, email, message: 'Duplicate email in this file. The first row is used.', type: 'duplicate' });
        continue;
      }
      seenEmails.add(email);
    }

    // Step 3: faculty first, so students can be mapped to the new records.
    for (const item of items) {
      if (item.skipped || item.kind !== 'faculty') continue;
      const rowNumber = item.rowNumber;
      const row = item.data;
      const email = row.email.trim().toLowerCase();
      const designation = normalizeDesignation(row.designation) as (typeof DESIGNATIONS)[number];
      if (!row.dept) {
        result.missing += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: 'Branch / department is missing. The account was saved with "General".',
          type: 'missing'
        });
      }

      const empKey = normId(row.empId);
      const existingByEmail = byEmail.get(email);
      const existingById = empKey ? byEmpId.get(empKey) : undefined;

      // The employee ID belongs to a different account than this email.
      if (existingByEmail && existingById && existingById.id !== existingByEmail.id) {
        result.duplicates += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: `Employee ID ${row.empId} already belongs to ${existingById.email}. This row was skipped.`,
          type: 'duplicate'
        });
        continue;
      }

      const base = {
        name: row.name,
        dept: row.dept || 'General',
        emp_id: row.empId || null,
        phone: row.phone || null,
        designation,
        is_counsellor: !!row.isCounsellor,
        email
      };

      if (existingByEmail) {
        if (existingByEmail.role === 'student') {
          result.rejected += 1;
          result.errors.push({ row: rowNumber, email, message: 'This email belongs to a student account.', type: 'rejected' });
          continue;
        }
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (row.name) patch.name = row.name;
        if (row.dept) patch.dept = row.dept;
        if (row.empId) patch.emp_id = row.empId;
        if (row.phone) patch.phone = row.phone;
        patch.designation = designation;
        if (row.isCounsellor === true || row.isCounsellor === false) patch.is_counsellor = row.isCounsellor;
        await supabase.from('profiles').update(patch).eq('id', existingByEmail.id);
        result.updated += 1;
        const merged = { ...existingByEmail, ...patch };
        byEmail.set(email, merged);
        if (empKey) byEmpId.set(empKey, merged);
        continue;
      }

      if (existingById) {
        // Same employee ID for another email: merge the data, keep the old login.
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (row.name) patch.name = row.name;
        if (row.dept) patch.dept = row.dept;
        if (row.phone) patch.phone = row.phone;
        patch.designation = designation;
        if (row.isCounsellor === true || row.isCounsellor === false) patch.is_counsellor = row.isCounsellor;
        await supabase.from('profiles').update(patch).eq('id', existingById.id);
        const merged = { ...existingById, ...patch };
        byEmail.set(String(existingById.email).toLowerCase(), merged);
        if (empKey) byEmpId.set(empKey, merged);
        result.duplicates += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: `Employee ID ${row.empId} already exists for ${existingById.email}. Data merged into that account.`,
          type: 'duplicate'
        });
        continue;
      }

      const password = temporaryPassword();
      const createLogin = () =>
        supabase.auth.admin.createUser({
          email,
          password,
          email_confirm: true
        });
      let { data: userData, error: userErr } = await createLogin();
      if (userErr && /already|registered|exists/i.test(userErr.message || '')) {
        if (await cleanupOrphanLogin(c.env, email)) {
          const retry = await createLogin();
          userData = retry.data;
          userErr = retry.error;
        }
      }
      if (userErr || !userData?.user) {
        result.rejected += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: friendlyImportError(userErr?.message, 'Could not create the login.'),
          type: 'rejected'
        });
        continue;
      }

      const { data: created, error: profileErr } = await supabase
        .from('profiles')
        .insert({
          id: userData.user.id,
          role: 'faculty',
          status: 'active',
          must_change_password: true,
          temp_password_expires_at: expiresAt,
          temp_password_cipher: await encryptSecret(c.env, password),
          temp_password_digest: await sha256Hex(`temp:${password}`),
          ...base
        })
        .select('id, role, email, name, is_counsellor, designation, student_id, emp_id')
        .single();

      if (profileErr || !created) {
        await supabase.auth.admin.deleteUser(userData.user.id);
        result.rejected += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: friendlyImportError(profileErr?.message, 'Could not save the profile.'),
          type: 'rejected'
        });
        continue;
      }

      result.facultyCreated += 1;
      result.temporaryCredentials.push({ email, password, expiresAt });
      byEmail.set(email, created);
      byName.set(row.name.trim().toLowerCase(), created);
      if (empKey) byEmpId.set(empKey, created);
    }

    // Step 4: students. A counsellor is optional: if it is given and found, the
    // student is assigned to that counsellor. If it is empty, the student is
    // still imported with no counsellor.
    for (const item of items) {
      if (item.skipped || item.kind !== 'student') continue;
      const rowNumber = item.rowNumber;
      const row = item.data;
      const email = row.email.trim().toLowerCase();
      const studentKey = normId(row.studentId);

      const missingFields: string[] = [];
      if (!row.studentId) missingFields.push('student ID');
      if (!row.year) missingFields.push('year');
      if (!row.dept) missingFields.push('branch');
      if (missingFields.length > 0) {
        result.missing += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: `Missing ${missingFields.join(', ')}. The student was imported without ${missingFields.join(', ')}. Add the details in People or in the next import.`,
          type: 'missing'
        });
      }

      let counsellorId: string | null = null;
      if (row.counsellor) {
        const needle = row.counsellor.trim().toLowerCase();
        const found = byEmail.get(needle) || byName.get(needle) || null;
        if (found && found.role !== 'student') {
          if (found.is_counsellor) {
            counsellorId = found.id;
          } else {
            result.needsReview += 1;
            result.errors.push({
              row: rowNumber,
              email,
              message: `${row.counsellor} is not marked as a counsellor. The student is imported without a counsellor.`,
              type: 'needs_review'
            });
          }
        } else {
          result.needsReview += 1;
          result.errors.push({
            row: rowNumber,
            email,
            message: `Counsellor "${row.counsellor}" was not found. The student is imported without a counsellor.`,
            type: 'needs_review'
          });
        }
      }

      const base = {
        name: row.name,
        dept: row.dept || 'General',
        student_id: row.studentId || null,
        year: row.year || null,
        program_type: row.programType || null,
        phone: row.phone || null,
        team_name: row.teamName || null,
        counsellor_id: counsellorId,
        email
      };

      const existingByEmail = byEmail.get(email);
      const existingById = studentKey ? byStudentId.get(studentKey) : undefined;

      // The student ID belongs to a different account than this email.
      if (existingByEmail && existingById && existingById.id !== existingByEmail.id) {
        result.duplicates += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: `Student ID ${row.studentId} already belongs to ${existingById.email}. This row was skipped.`,
          type: 'duplicate'
        });
        continue;
      }

      const target = existingByEmail || existingById;

      if (target) {
        if (target.role !== 'student') {
          result.rejected += 1;
          result.errors.push({ row: rowNumber, email, message: 'This email belongs to a faculty account.', type: 'rejected' });
          continue;
        }
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        for (const [key, value] of Object.entries(base)) {
          if (key === 'counsellor_id' || key === 'email') continue;
          if (value !== null && value !== '') patch[key] = value;
        }
        if (counsellorId) patch.counsellor_id = counsellorId;
        await supabase.from('profiles').update(patch).eq('id', target.id);
        const merged = { ...target, ...patch };
        byEmail.set(String(target.email).toLowerCase(), merged);
        if (studentKey) byStudentId.set(studentKey, merged);
        if (existingById && !existingByEmail) {
          result.duplicates += 1;
          result.errors.push({
            row: rowNumber,
            email,
            message: `Student ID ${row.studentId} already exists for ${target.email}. Data merged into that account.`,
            type: 'duplicate'
          });
        } else {
          result.updated += 1;
        }
        continue;
      }

      const password = sharedStudentPassword || temporaryPassword();
      const createLogin = () =>
        supabase.auth.admin.createUser({
          email,
          password,
          email_confirm: true
        });
      let { data: userData, error: userErr } = await createLogin();
      if (userErr && /already|registered|exists/i.test(userErr.message || '')) {
        if (await cleanupOrphanLogin(c.env, email)) {
          const retry = await createLogin();
          userData = retry.data;
          userErr = retry.error;
        }
      }
      if (userErr || !userData?.user) {
        result.rejected += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: friendlyImportError(userErr?.message, 'Could not create the login.'),
          type: 'rejected'
        });
        continue;
      }

      const { data: created, error: profileErr } = await supabase
        .from('profiles')
        .insert({
          id: userData.user.id,
          role: 'student',
          status: 'active',
          ...base
        })
        .select('id, role, email, name, is_counsellor, designation, student_id, emp_id')
        .single();

      if (profileErr || !created) {
        await supabase.auth.admin.deleteUser(userData.user.id);
        result.rejected += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: friendlyImportError(profileErr?.message, 'Could not save the profile.'),
          type: 'rejected'
        });
        continue;
      }

      result.studentsCreated += 1;
      if (!sharedStudentPassword) result.temporaryCredentials.push({ email, password, expiresAt });
      byEmail.set(email, created);
      if (studentKey) byStudentId.set(studentKey, created);
    }

    // Keep the failure reasons in the log, so the admin and the faculty who
    // imported the data can see what was missing or what caused the issue.
    const issues = result.errors.map((e) => ({
      row: e.row,
      email: e.email,
      type: e.type,
      message: e.message
    }));
    await logAudit(c, adminUser.id, 'IMPORT_ROWS', 'profiles', 'bulk', null, {
      status: issues.length > 0 ? 'needs_attention' : 'completed',
      source: 'student_import',
      facultyCreated: result.facultyCreated,
      studentsCreated: result.studentsCreated,
      updated: result.updated,
      duplicates: result.duplicates,
      rejected: result.rejected,
      missing: result.missing,
      needsReview: result.needsReview,
      issues: issues.slice(0, 100)
    });

    return c.json({ success: true, ...result });
  }
);

// Kept for older clients.
importRoutes.post(
  '/students',
  requireAuth,
  requireRole('admin'),
  async (c) => errorResponse(c, 410, 'ENDPOINT_MOVED', 'Use /api/import/rows.')
);

export default importRoutes;
