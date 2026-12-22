import { PERMISSION_KEYS, type PermissionKey, type Profile } from '@cii/shared';
import { getSupabase } from './db';
import type { Env } from '../config';

const ALL_KEYS: PermissionKey[] = [...PERMISSION_KEYS];

/** Permissions granted to a faculty member that are still active. */
export async function getGrantedPermissions(env: Env, userId: string): Promise<PermissionKey[]> {
  const supabase = getSupabase(env);
  const { data } = await supabase
    .from('faculty_permissions')
    .select('permission_key')
    .eq('faculty_user_id', userId)
    .is('revoked_at', null);
  const keys = new Set((data ?? []).map((row) => row.permission_key as PermissionKey));
  return ALL_KEYS.filter((key) => keys.has(key));
}

/** Admins hold every permission. Faculty hold only what an admin granted. */
export async function getEffectivePermissions(env: Env, profile: Pick<Profile, 'id' | 'role'>): Promise<PermissionKey[]> {
  if (profile.role === 'admin') return ALL_KEYS;
  if (profile.role !== 'faculty') return [];
  return getGrantedPermissions(env, profile.id);
}

export async function hasPermission(
  env: Env,
  profile: Pick<Profile, 'id' | 'role'>,
  key: PermissionKey
): Promise<boolean> {
  if (profile.role === 'admin') return true;
  if (profile.role !== 'faculty') return false;
  const granted = await getGrantedPermissions(env, profile.id);
  return granted.includes(key);
}
