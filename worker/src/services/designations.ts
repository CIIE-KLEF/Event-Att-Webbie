import { getSupabase } from './db';
import type { Env } from '../config';

// Same rule as the database column: case, spaces and underscores do not matter.
export function designationKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').replace(/_/g, ' ').toLowerCase();
}

// Returns the stored label for a designation, so duplicates are not created.
export async function canonicalDesignation(env: Env, raw: string): Promise<string> {
  const label = raw.trim().replace(/\s+/g, ' ');
  const supabase = getSupabase(env);
  await supabase.from('designations').upsert({ label }, { onConflict: 'normalized', ignoreDuplicates: true });
  const { data, error } = await supabase.from('designations').select('label').eq('normalized', designationKey(label)).single();
  if (error || !data) throw new Error(`DESIGNATION_SAVE_FAILED: ${error?.message || 'not found'}`);
  return data.label;
}
