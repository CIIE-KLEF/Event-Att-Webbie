import type { Env } from '../config';
import { getSupabase } from './db';
import { deleteFromR2 } from './r2';

export interface RemovalSummary {
  requests: number;
  approvals: number;
  documents: number;
}

// Find every login record for an email address.
export async function findAuthUsersByEmail(
  env: Env,
  email: string
): Promise<Array<{ id: string; email: string }>> {
  const target = email.trim().toLowerCase();
  if (!target) return [];
  const supabase = getSupabase(env);
  const found: Array<{ id: string; email: string }> = [];
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data?.users?.length) break;
    for (const user of data.users) {
      if ((user.email || '').trim().toLowerCase() === target) {
        found.push({ id: user.id, email: user.email || '' });
      }
    }
    if (data.users.length < 1000) break;
  }
  return found;
}

// A deleted profile can leave its login behind, for example after a manual
// profile delete or a failed rollback. Remove only logins that have no
// profile, so the same email can be used again. Active profiles are untouched.
export async function cleanupOrphanLogin(env: Env, email: string): Promise<boolean> {
  const supabase = getSupabase(env);
  const users = await findAuthUsersByEmail(env, email);
  let removed = false;
  for (const user of users) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', user.id)
      .maybeSingle();
    if (profile) continue;
    const { error } = await supabase.auth.admin.deleteUser(user.id);
    if (!error) removed = true;
  }
  return removed;
}

// Remove a person, their login, their files and all linked records.
// Linked history is deleted too, so a faculty member or student can be removed
// even when requests or approvals exist.
export async function removePerson(
  env: Env,
  userId: string
): Promise<{ ok: true; summary: RemovalSummary | null } | { ok: false; message: string }> {
  const supabase = getSupabase(env);

  const { data: profileRow } = await supabase
    .from('profiles')
    .select('email')
    .eq('id', userId)
    .maybeSingle();
  const email = String(profileRow?.email || '').trim().toLowerCase();

  // Find the stored files to delete from R2 as well.
  const keys = new Set<string>();
  const { data: ownedDocs } = await supabase.from('documents').select('r2_key').eq('owner_id', userId);
  for (const doc of ownedDocs || []) keys.add(doc.r2_key);

  const { data: requestRows } = await supabase.from('event_requests').select('id').eq('student_id', userId);
  const requestIds = (requestRows || []).map((r) => r.id);
  if (requestIds.length > 0) {
    const { data: linkedDocs } = await supabase.from('documents').select('r2_key').in('request_id', requestIds);
    for (const doc of linkedDocs || []) keys.add(doc.r2_key);
  }

  if (env.R2_BUCKET && keys.size > 0) {
    for (const key of keys) {
      try {
        await deleteFromR2(env.R2_BUCKET, key);
      } catch {
        // The database records are still removed below.
      }
    }
  }

  // Delete linked requests, approvals, documents and idempotency rows in one
  // transaction. Protected triggers are handled inside the database function.
  const { data, error: purgeErr } = await supabase.rpc('remove_person_data', { p_user_id: userId });
  if (purgeErr) {
    return { ok: false, message: purgeErr.message || 'Could not delete linked records.' };
  }

  // Deleting the login also deletes the profile row.
  const { error: authErr } = await supabase.auth.admin.deleteUser(userId);
  if (authErr) {
    // Try every login with the same email, then confirm the account is gone.
    let remainingError: { message?: string } | null = authErr;
    if (email) {
      const users = await findAuthUsersByEmail(env, email);
      for (const user of users) {
        const { error } = await supabase.auth.admin.deleteUser(user.id);
        if (!error) remainingError = null;
      }
    }
    if (remainingError) {
      const { data: stillThere } = await supabase
        .from('profiles')
        .select('id')
        .eq('id', userId)
        .maybeSingle();
      const logins = email ? await findAuthUsersByEmail(env, email) : [];
      if (!stillThere && logins.length === 0) remainingError = null;
    }
    if (remainingError) {
      return { ok: false, message: remainingError.message || 'Could not delete the login.' };
    }
  }

  return { ok: true, summary: (data as RemovalSummary | null) ?? null };
}
