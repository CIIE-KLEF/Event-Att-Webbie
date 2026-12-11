import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { ImportStudentsSchema, FacultyDesignationSchema } from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import { encryptSecret } from '../services/secrets';
import { sha256Hex } from '../services/mfa';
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

importRoutes.post(
  '/rows',
  requireAuth,
  requireRole('admin'),
  rateLimit({ max: 5, windowSeconds: 60 }),
  zValidator('json', ImportStudentsSchema),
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

    // Existing people, by email and by normalised name.
    const { data: existingProfiles } = await supabase
      .from('profiles')
      .select('id, role, email, name, is_counsellor, designation')
      .order('created_at', { ascending: true });

    const byEmail = new Map<string, any>();
    const byName = new Map<string, any>();
    for (const p of existingProfiles || []) {
      if (p.email) byEmail.set(String(p.email).toLowerCase(), p);
      byName.set(String(p.name || '').trim().toLowerCase(), p);
    }

    const seenEmails = new Set<string>();
    const duplicateRows = new Set<number>();
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

    const classify = (row: (typeof body.rows)[number]) => {
      if (row.kind) return row.kind;
      if (normalizeDesignation(row.designation)) return 'faculty';
      return 'student';
    };

    // Pass 1: faculty first, so students can be mapped to the new records.
    for (let i = 0; i < body.rows.length; i += 1) {
      const row = body.rows[i];
      const rowNumber = i + 1;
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
      if (seenEmails.has(email)) {
        duplicateRows.add(i);
        result.duplicates += 1;
        result.errors.push({ row: rowNumber, email, message: 'Duplicate email in this file. The first row is used.', type: 'duplicate' });
        continue;
      }
      seenEmails.add(email);

      if (classify(row) !== 'faculty') continue;

      const designation = normalizeDesignation(row.designation) as (typeof DESIGNATIONS)[number] | null;
      if (!designation) {
        result.rejected += 1;
        result.errors.push({
          row: rowNumber,
          email,
          message: 'Faculty designation must be Professor, HOD, Assistant Professor, Deputy HOD or Associate Professor.',
          type: 'rejected'
        });
        continue;
      }
      if (!row.dept) result.missing += 1;

      const existing = byEmail.get(email);
      const base = {
        name: row.name,
        dept: row.dept || 'General',
        emp_id: row.empId || null,
        phone: row.phone || null,
        designation,
        is_counsellor: !!row.isCounsellor,
        email
      };

      if (existing) {
        if (existing.role === 'student') {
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
        await supabase.from('profiles').update(patch).eq('id', existing.id);
        result.updated += 1;
        byEmail.set(email, { ...existing, ...patch });
        continue;
      }

      const password = temporaryPassword();
      const { data: userData, error: userErr } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true
      });
      if (userErr || !userData?.user) {
        result.rejected += 1;
        result.errors.push({ row: rowNumber, email, message: userErr?.message || 'Could not create the login.', type: 'rejected' });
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
        .select('id, role, email, name, is_counsellor, designation')
        .single();

      if (profileErr || !created) {
        await supabase.auth.admin.deleteUser(userData.user.id);
        result.rejected += 1;
        result.errors.push({ row: rowNumber, email, message: profileErr?.message || 'Could not save the profile.', type: 'rejected' });
        continue;
      }

      result.facultyCreated += 1;
      result.temporaryCredentials.push({ email, password, expiresAt });
      byEmail.set(email, created);
      byName.set(row.name.trim().toLowerCase(), created);
    }

    // Pass 2: students, with counsellor mapping.
    for (let i = 0; i < body.rows.length; i += 1) {
      const row = body.rows[i];
      const rowNumber = i + 1;
      const email = row.email.trim().toLowerCase();
      if (classify(row) === 'faculty') continue;
      if (!seenEmails.has(email) || duplicateRows.has(i)) continue;

      const existing = byEmail.get(email);
      if (!row.studentId) result.missing += 1;
      if (!row.year) result.missing += 1;
      if (!row.dept) result.missing += 1;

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
              message: `${row.counsellor} is not marked as a counsellor. Assign the student manually.`,
              type: 'needs_review'
            });
          }
        } else {
          result.needsReview += 1;
          result.errors.push({
            row: rowNumber,
            email,
            message: `Counsellor "${row.counsellor}" was not found. Assign the student manually.`,
            type: 'needs_review'
          });
        }
      } else {
        result.needsReview += 1;
      }

      const base = {
        name: row.name,
        dept: row.dept || 'General',
        student_id: row.studentId || null,
        year: row.year || null,
        phone: row.phone || null,
        team_name: row.teamName || null,
        counsellor_id: counsellorId,
        email
      };

      if (existing) {
        if (existing.role !== 'student') {
          result.rejected += 1;
          result.errors.push({ row: rowNumber, email, message: 'This email belongs to a faculty account.', type: 'rejected' });
          continue;
        }
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        for (const [key, value] of Object.entries(base)) {
          if (key === 'counsellor_id') continue;
          if (value !== null && value !== '') patch[key] = value;
        }
        if (counsellorId) patch.counsellor_id = counsellorId;
        await supabase.from('profiles').update(patch).eq('id', existing.id);
        result.updated += 1;
        continue;
      }

      const password = sharedStudentPassword || temporaryPassword();
      const { data: userData, error: userErr } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true
      });
      if (userErr || !userData?.user) {
        result.rejected += 1;
        result.errors.push({ row: rowNumber, email, message: userErr?.message || 'Could not create the login.', type: 'rejected' });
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
        .select('id, role, email, name, is_counsellor, designation')
        .single();

      if (profileErr || !created) {
        await supabase.auth.admin.deleteUser(userData.user.id);
        result.rejected += 1;
        result.errors.push({ row: rowNumber, email, message: profileErr?.message || 'Could not save the profile.', type: 'rejected' });
        continue;
      }

      result.studentsCreated += 1;
      if (!sharedStudentPassword) result.temporaryCredentials.push({ email, password, expiresAt });
      byEmail.set(email, created);
    }

    await logAudit(c.env, adminUser.id, 'IMPORT_ROWS', 'profiles', 'bulk', null, {
      facultyCreated: result.facultyCreated,
      studentsCreated: result.studentsCreated,
      updated: result.updated,
      rejected: result.rejected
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
