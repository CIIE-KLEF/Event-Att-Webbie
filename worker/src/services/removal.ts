import type { getSupabase } from './db';

type Db = ReturnType<typeof getSupabase>;

// Rows that tie a person to the portal. A removal is refused while any exist.
export async function historyCount(supabase: Db, userId: string): Promise<number> {
  const counts = await Promise.all([
    supabase.from('event_requests').select('id', { count: 'exact', head: true }).eq('student_id', userId),
    supabase.from('medical_requests').select('id', { count: 'exact', head: true }).eq('student_id', userId),
    supabase.from('approvals').select('id', { count: 'exact', head: true }).eq('approver_id', userId)
  ]);
  return counts.reduce((sum, r) => sum + (r.count || 0), 0);
}
