import {
  buildParticipationRecords,
  resolveEligibleBatch,
  type EligibleBatch,
  type ParticipationRecord,
  type RawRequestRef,
  type StudentRef
} from '@cii/shared';
import { getSupabase } from './db';
import { fetchAllRows } from './paging';
import { sendEmail } from './notification';
import type { Env } from '../config';

export interface EligibleStudent extends StudentRef {
  id: string;
  name: string;
  email: string | null;
  dept: string | null;
  student_id: string | null;
  year: string | null;
  team_name?: string | null;
  status: string | null;
  batch: EligibleBatch;
}

export interface MentorLite {
  id: string;
  name: string;
  display_name: string | null;
  email: string | null;
  emp_id: string | null;
  dept: string | null;
  designation: string | null;
  status?: string | null;
}

export interface ActiveMapping {
  id: string;
  student_id: string;
  mentor_id: string;
  assigned_at: string;
  assigned_by: string | null;
}

/** Every eligible (Y23/Y24/Y25) student profile in the portal. */
export async function loadEligibleStudents(env: Env): Promise<EligibleStudent[]> {
  const rows = await fetchAllRows<Record<string, unknown>>((from, to) =>
    getSupabase(env)
      .from('profiles')
      .select('id, role, name, email, dept, student_id, year, team_name, status')
      .eq('role', 'student')
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
  );
  const out: EligibleStudent[] = [];
  for (const row of rows) {
    const batch = resolveEligibleBatch(row.year as string | null, row.student_id as string | null);
    if (!batch) continue;
    out.push({
      id: row.id as string,
      name: (row.name as string) || '',
      email: (row.email as string | null) || null,
      dept: (row.dept as string | null) || null,
      student_id: (row.student_id as string | null) || null,
      year: (row.year as string | null) || null,
      team_name: (row.team_name as string | null) || null,
      status: (row.status as string | null) || null,
      batch
    });
  }
  return out;
}

/** Active faculty accounts that can be selected as mentors. */
export async function loadMentorFaculty(env: Env): Promise<MentorLite[]> {
  return fetchAllRows<MentorLite>((from, to) =>
    getSupabase(env)
      .from('profiles')
      .select('id, name, display_name, email, emp_id, dept, designation, status')
      .eq('role', 'faculty')
      .eq('status', 'active')
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
  );
}

/** Active primary mentor per student: student_id -> mentor. */
export async function loadActiveMappings(env: Env): Promise<ActiveMapping[]> {
  return fetchAllRows<ActiveMapping>((from, to) =>
    getSupabase(env)
      .from('mentor_mappings')
      .select('id, student_id, mentor_id, assigned_at, assigned_by')
      .eq('active', true)
      .eq('is_primary', true)
      .order('id', { ascending: true })
      .range(from, to)
  );
}

export async function loadProfileNames(env: Env, ids: string[]): Promise<Map<string, { name: string; email: string | null; display_name: string | null }>> {
  const supabase = getSupabase(env);
  const map = new Map<string, { name: string; email: string | null; display_name: string | null }>();
  const unique = [...new Set(ids.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 100) chunks.push(unique.slice(i, i + 100));
  // Chunks are independent, so they run in parallel rather than one hop after another.
  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const { data, error } = await supabase.from('profiles').select('id, name, display_name, email').in('id', chunk);
      if (error) throw new Error('Participation read failed: ' + error.message);
      return data || [];
    })
  );
  for (const p of results.flat()) {
    map.set(p.id as string, {
      name: (p.name as string) || '',
      display_name: (p.display_name as string | null) || null,
      email: (p.email as string | null) || null
    });
  }
  return map;
}

export interface ParticipationDataset {
  records: ParticipationRecord[];
  students: Map<string, EligibleStudent>;
  mentorByStudent: Map<string, { id: string; name: string }>;
  mentors: MentorLite[];
}

const REQUEST_COLUMNS =
  'id, student_id, event_name, event_category, start_date, end_date, venue, purpose, team_name, status, created_at, updated_at, completed_at, deleted_at';

async function fetchEventRequestsForStudents(env: Env, studentIds?: string[]): Promise<RawRequestRef[]> {
  if (studentIds && studentIds.length === 0) return [];
  const supabase = getSupabase(env);
  const pageOf = (ids?: string[]) => (from: number, to: number) => {
    let q = supabase.from('event_requests').select(REQUEST_COLUMNS).is('deleted_at', null);
    if (ids) q = q.in('student_id', ids);
    return q.order('start_date', { ascending: false }).order('id', { ascending: true }).range(from, to);
  };
  if (!studentIds) return fetchAllRows<RawRequestRef>(pageOf());
  const chunks: string[][] = [];
  for (let i = 0; i < studentIds.length; i += 100) chunks.push(studentIds.slice(i, i + 100));
  const parts = await Promise.all(chunks.map((chunk) => fetchAllRows<RawRequestRef>(pageOf(chunk))));
  return parts.flat();
}

/** Full participation data for the primary administrator (all eligible students). */
export async function loadParticipationDataset(env: Env): Promise<ParticipationDataset> {
  const [studentsList, mappingRows, mentors, requests] = await Promise.all([
    loadEligibleStudents(env),
    loadActiveMappings(env),
    loadMentorFaculty(env),
    fetchEventRequestsForStudents(env)
  ]);

  const students = new Map<string, EligibleStudent>();
  for (const s of studentsList) students.set(s.id, s);

  const mentorByStudent = new Map<string, { id: string; name: string }>();
  for (const row of mappingRows) {
    const mentor = mentors.find((m) => m.id === row.mentor_id);
    if (!mentor) continue;
    mentorByStudent.set(row.student_id, { id: mentor.id, name: mentor.display_name || mentor.name });
  }

  const records = buildParticipationRecords(
    requests,
    students as unknown as Map<string, StudentRef>,
    mentorByStudent
  );
  return { records, students, mentorByStudent, mentors };
}

/** Participation data limited to the students actively mapped to one mentor. */
export async function loadMentorDataset(
  env: Env,
  mentorId: string
): Promise<{ dataset: ParticipationDataset; menteeIds: string[] }> {
  const [studentsList, mappingRows, mentors] = await Promise.all([
    loadEligibleStudents(env),
    loadActiveMappings(env),
    loadMentorFaculty(env)
  ]);
  const students = new Map<string, EligibleStudent>();
  for (const s of studentsList) students.set(s.id, s);
  // Only students with an active primary mapping to this mentor. Reassignment
  // removes the old active row, so old mentors lose access at once.
  const menteeIds = mappingRows.filter((m) => m.mentor_id === mentorId && students.has(m.student_id)).map((m) => m.student_id);
  const requests = await fetchEventRequestsForStudents(env, menteeIds);
  const self = mentors.find((m) => m.id === mentorId);
  const mentorByStudent = new Map<string, { id: string; name: string }>();
  for (const id of menteeIds) {
    mentorByStudent.set(id, { id: mentorId, name: self ? self.display_name || self.name : 'Mentor' });
  }
  const records = buildParticipationRecords(
    requests,
    students as unknown as Map<string, StudentRef>,
    mentorByStudent
  );
  return { dataset: { records, students, mentorByStudent, mentors }, menteeIds };
}

/** True only when the student is currently mapped to this mentor. */
export async function isActiveMentee(env: Env, mentorId: string, studentId: string): Promise<boolean> {
  const supabase = getSupabase(env);
  const { data } = await supabase
    .from('mentor_mappings')
    .select('id')
    .eq('mentor_id', mentorId)
    .eq('student_id', studentId)
    .eq('active', true)
    .eq('is_primary', true)
    .maybeSingle();
  return !!data;
}

/** The active mentor of a student, with email for notifications. */
export async function getActiveMentor(
  env: Env,
  studentId: string
): Promise<{ id: string; name: string; email: string | null } | null> {
  const supabase = getSupabase(env);
  const { data: mapping } = await supabase
    .from('mentor_mappings')
    .select('mentor_id')
    .eq('student_id', studentId)
    .eq('active', true)
    .eq('is_primary', true)
    .maybeSingle();
  if (!mapping?.mentor_id) return null;
  const { data: mentor } = await supabase
    .from('profiles')
    .select('id, name, display_name, email, role, status')
    .eq('id', mapping.mentor_id)
    .maybeSingle();
  if (!mentor || mentor.role !== 'faculty' || mentor.status !== 'active') return null;
  return {
    id: mentor.id as string,
    name: (mentor.display_name as string) || (mentor.name as string),
    email: (mentor.email as string | null) || null
  };
}

// ---------------------------------------------------------------------------
// Mentor notifications: in-app row (deduplicated) + optional email.
// ---------------------------------------------------------------------------
export type MentorNotificationType =
  | 'request_submitted'
  | 'request_approved'
  | 'request_rejected'
  | 'proof_submitted'
  | 'participation_verified';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);
}

export interface MentorNotificationInput {
  requestId: string;
  studentName: string;
  eventName: string;
  eventId?: string;
  documentId?: string;
}

/**
 * Notify the active mentor of a student about one participation update.
 * A dedupe key stops the same update from creating two notifications or two
 * emails. Returns true only when a new notification was created.
 */
export async function notifyMentor(
  env: Env,
  studentId: string,
  type: MentorNotificationType,
  input: MentorNotificationInput
): Promise<boolean> {
  const mentor = await getActiveMentor(env, studentId);
  if (!mentor) return false;

  const dedupeKey =
    type === 'proof_submitted'
      ? `mentor:${type}:${input.requestId}:${input.documentId || 'proof'}`
      : `mentor:${type}:${input.requestId}`;

  const student = input.studentName || 'A student';
  const event = input.eventName || 'an event';
  let title = '';
  let body = '';
  switch (type) {
    case 'request_submitted':
      title = `New event request from ${student}`;
      body = `${student} submitted an event participation request for "${event}".`;
      break;
    case 'request_approved':
      title = `Event request approved for ${student}`;
      body = `${student}'s request for "${event}" is approved. Attendance is not verified yet.`;
      break;
    case 'request_rejected':
      title = `Event request rejected for ${student}`;
      body = `${student}'s request for "${event}" was rejected.`;
      break;
    case 'proof_submitted':
      title = `Participation proof submitted by ${student}`;
      body = `${student} submitted post-event proof for "${event}".`;
      break;
    case 'participation_verified':
      title = `Participation verified for ${student}`;
      body = `${student}'s participation in "${event}" is verified as completed.`;
      break;
  }

  const link = input.eventId
    ? `/faculty/mentees?focus=${encodeURIComponent(input.eventId)}`
    : '/faculty/mentees';

  const supabase = getSupabase(env);
  const { data: inserted, error } = await supabase
    .from('notifications')
    .upsert(
      {
        user_id: mentor.id,
        type,
        title,
        body,
        link,
        dedupe_key: dedupeKey
      },
      { onConflict: 'dedupe_key', ignoreDuplicates: true }
    )
    .select('id');

  if (error) {
    console.error('[mentor-notify] insert failed', error.message);
    return false;
  }
  if (!inserted || inserted.length === 0) return false;

  if (mentor.email) {
    const base = env.APP_URL || 'https://hti.ccwu.cc';
    await sendEmail(
      env,
      mentor.email,
      title,
      `<p>Hello ${escapeHtml(mentor.name)},</p><p>${escapeHtml(body)}</p>` +
        `<p><a href="${base}${link}">Open Dashboard</a></p>`
    );
  }
  return true;
}

// ---------------------------------------------------------------------------
// Student notifications: in-app rows for the student on request outcomes.
// ---------------------------------------------------------------------------
export type StudentNotificationType =
  | 'request_approved'
  | 'request_rejected'
  | 'participation_verified';

export interface StudentNotificationInput {
  requestId: string;
  eventName: string;
}

export async function notifyStudent(
  env: Env,
  studentId: string,
  type: StudentNotificationType,
  input: StudentNotificationInput
): Promise<boolean> {
  const event = input.eventName || 'an event';
  let title = '';
  let body = '';
  switch (type) {
    case 'request_approved':
      title = `Event request approved`;
      body = `Your request for "${event}" is approved. Attendance is not verified yet.`;
      break;
    case 'request_rejected':
      title = `Event request rejected`;
      body = `Your request for "${event}" was rejected.`;
      break;
    case 'participation_verified':
      title = `Participation verified`;
      body = `Your participation in "${event}" is verified as completed.`;
      break;
  }

  const link = `/event/${encodeURIComponent(input.requestId)}`;
  const dedupeKey = `student:${type}:${input.requestId}`;

  const supabase = getSupabase(env);
  const { data: inserted, error } = await supabase
    .from('notifications')
    .upsert(
      {
        user_id: studentId,
        type,
        title,
        body,
        link,
        dedupe_key: dedupeKey
      },
      { onConflict: 'dedupe_key', ignoreDuplicates: true }
    )
    .select('id');

  if (error) {
    console.error('[student-notify] insert failed', error.message);
    return false;
  }
  if (!inserted || inserted.length === 0) return false;
  return true;
}
