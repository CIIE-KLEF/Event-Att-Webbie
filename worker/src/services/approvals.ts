import { getSupabase } from './db';
import type { Env } from '../config';
import type { Profile, RequestType, ResolvedApproverStep } from '@cii/shared';

export interface FacultyLite {
  id: string;
  name: string;
  display_name: string | null;
  designation: string | null;
  is_counsellor: boolean;
  phone: string | null;
  email: string | null;
}

export async function listFaculty(env: Env): Promise<FacultyLite[]> {
  const supabase = getSupabase(env);
  const { data } = await supabase
    .from('profiles')
    .select('id, name, display_name, designation, is_counsellor, phone, email')
    .in('role', ['faculty', 'admin'])
    .eq('status', 'active');
  return (data || []) as FacultyLite[];
}

/** The default first step: the student's own counsellor, for every request. */
export const COUNSELLOR_STEP_KEY = 'student_counsellor';

/**
 * Active approval steps for a request type, with the faculty who holds each step.
 * counsellorId fills the counsellor step for one student's request.
 */
export async function getResolvedSteps(
  env: Env,
  requestType: RequestType,
  faculty?: FacultyLite[],
  counsellorId?: string | null
): Promise<ResolvedApproverStep[]> {
  const supabase = getSupabase(env);
  const { data: steps } = await supabase
    .from('approval_steps')
    .select('*')
    .eq('request_type', requestType)
    .eq('active', true)
    .order('step_order', { ascending: true });

  if (!steps || steps.length === 0) return [];

  const people = faculty || (await listFaculty(env));

  return steps.map((step) => {
    const key: string = step.approver_key;
    let holder: FacultyLite | undefined;
    if (key.startsWith('faculty:')) {
      const id = key.slice('faculty:'.length);
      holder = people.find((p) => p.id === id);
    } else if (key === COUNSELLOR_STEP_KEY && counsellorId) {
      holder = people.find((p) => p.id === counsellorId);
    }
    const shownName = holder?.display_name?.trim() || holder?.name || step.call_sign;
    return {
      ...step,
      faculty_id: holder?.id || null,
      faculty_name: holder?.name || null,
      faculty_display_name: holder?.display_name || null,
      shown_name: shownName
    } as ResolvedApproverStep;
  });
}

/** The live step key of this faculty member for a request type, if any. */
export async function resolveApproverKey(
  env: Env,
  profile: Profile,
  requestType: RequestType,
  requestedKey?: string | null,
  counsellorId?: string | null
): Promise<string | null> {
  const steps = await getResolvedSteps(env, requestType, undefined, counsellorId);
  if (steps.length === 0) return null;

  const isAdmin = profile.role === 'admin';
  if (isAdmin) {
    if (requestedKey && steps.some((s) => s.approver_key === requestedKey)) return requestedKey;
    return steps[0].approver_key;
  }

  const direct = steps.find((s) => s.approver_key === `faculty:${profile.id}`);
  if (direct) return direct.approver_key;

  if (requestedKey) {
    const step = steps.find((s) => s.approver_key === requestedKey);
    if (step && step.faculty_id === profile.id) return step.approver_key;
  }

  return null;
}

export async function getCounsellor(env: Env, profile: Profile): Promise<Profile | null> {
  // A student sees only the counsellor assigned to them, never a fallback.
  if (!profile.counsellor_id) return null;
  const supabase = getSupabase(env);
  const { data } = await supabase
    .from('profiles')
    .select('id, name, dept, display_name, designation, is_counsellor, role, status, email')
    .eq('id', profile.counsellor_id)
    .maybeSingle();
  if (!data || data.role !== 'faculty' || data.status !== 'active') return null;
  return data as unknown as Profile;
}
