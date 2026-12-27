import type { Env } from '../config';
import { getSupabase } from './db';
import { deleteFromR2 } from './r2';

export interface RemovalSummary {
  requests: number;
  approvals: number;
  documents: number;
}

// Remove a person, their login, their files and all linked records.
// Linked history is deleted too, so a faculty member or student can be removed
// even when requests or approvals exist.
export async function removePerson(
  env: Env,
  userId: string
): Promise<{ ok: true; summary: RemovalSummary | null } | { ok: false; message: string }> {
  const supabase = getSupabase(env);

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
    return { ok: false, message: authErr.message || 'Could not delete the login.' };
  }

  return { ok: true, summary: (data as RemovalSummary | null) ?? null };
}
