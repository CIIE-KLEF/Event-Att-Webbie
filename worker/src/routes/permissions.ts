import { Hono, type Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { FacultyPermissionsSchema, PERMISSION_KEYS, blockedPrivilegedChanges, type PermissionKey } from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { hasPermission, getGrantedPermissions, getEffectivePermissions } from '../services/permissions';
import { errorResponse } from '../utils/response';
import type { Env } from '../config';

const permissions = new Hono<{ Bindings: Env }>();

// Effective permissions of the signed-in user. The Worker and its middleware
// still enforce every key; this list only shapes the interface.
permissions.get('/me', async (c) => {
  const profile = c.get('profile');
  return c.json({ permissions: await getEffectivePermissions(c.env, profile) });
});

async function canManage(c: Context<{ Bindings: Env }>): Promise<boolean> {
  const profile = c.get('profile');
  if (profile.role === 'admin') return true;
  return (
    (await hasPermission(c.env, profile, 'faculty.permissions.manage')) ||
    (await hasPermission(c.env, profile, 'admin.access.manage'))
  );
}

// Faculty list with active permissions.
permissions.get('/faculty', async (c) => {
  if (!(await canManage(c))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to manage faculty permissions.');
  }
  const supabase = getSupabase(c.env);
  const { data: people, error } = await supabase
    .from('profiles')
    .select('id, name, email, dept, designation, status, is_counsellor')
    .eq('role', 'faculty')
    .order('name', { ascending: true });
  if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not load faculty.');

  const { data: grants } = await supabase
    .from('faculty_permissions')
    .select('faculty_user_id, permission_key')
    .is('revoked_at', null);
  const byUser = new Map<string, PermissionKey[]>();
  for (const row of grants ?? []) {
    const list = byUser.get(row.faculty_user_id as string) ?? [];
    list.push(row.permission_key as PermissionKey);
    byUser.set(row.faculty_user_id as string, list);
  }

  const data = (people ?? []).map((p) => ({
    ...p,
    permissions: PERMISSION_KEYS.filter((k) => (byUser.get(p.id as string) ?? []).includes(k))
  }));
  return c.json({ data, permissionKeys: PERMISSION_KEYS });
});

// Every grant and revoke for one faculty member, newest first.
permissions.get('/faculty/:id/history', async (c) => {
  if (!(await canManage(c))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view permission history.');
  }
  const supabase = getSupabase(c.env);
  const id = c.req.param('id');
  const { data, error } = await supabase
    .from('faculty_permissions')
    .select('*')
    .eq('faculty_user_id', id)
    .order('granted_at', { ascending: false });
  if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not load permission history.');

  const actorIds = [...new Set((data ?? []).map((r) => r.granted_by as string | null).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data: actors } = await supabase.from('profiles').select('id, name').in('id', actorIds);
    for (const a of actors ?? []) names.set(a.id as string, a.name as string);
  }
  return c.json({
    data: (data ?? []).map((r) => ({ ...r, granted_by_name: r.granted_by ? names.get(r.granted_by as string) || null : null }))
  });
});

// Replace the active permission set for one faculty member. Removed keys keep
// their row with revoked_at set, so the history stays complete.
permissions.put('/faculty/:id', zValidator('json', FacultyPermissionsSchema), async (c) => {
  const user = c.get('authUser');
  const profile = c.get('profile');
  const env = c.env;
  const supabase = getSupabase(env);
  const targetId = c.req.param('id');
  const body = c.req.valid('json');
  const actorIsAdmin = profile.role === 'admin';
  const actorCanManage =
    actorIsAdmin ||
    (await hasPermission(env, profile, 'faculty.permissions.manage')) ||
    (await hasPermission(env, profile, 'admin.access.manage'));

  if (!actorCanManage) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to manage faculty permissions.');
  }
  if (targetId === user.id) {
    return errorResponse(c, 400, 'SELF_CHANGE', 'You cannot change your own permissions.');
  }

  const { data: target } = await supabase.from('profiles').select('id, role, name').eq('id', targetId).single();
  if (!target || target.role !== 'faculty') {
    return errorResponse(c, 404, 'NOT_FOUND', 'Faculty user not found.');
  }

  const requested = new Set<PermissionKey>(body.permissions);
  const current = await getGrantedPermissions(env, targetId);
  const currentSet = new Set(current);

  // Only an administrator can grant or revoke the privileged keys. This also
  // stops a second administrator from raising their own access or that of others.
  const blocked = blockedPrivilegedChanges(profile.role, current, [...requested]);
  if (blocked.length > 0) {
    return errorResponse(
      c,
      403,
      'ADMIN_ONLY',
      `Only the primary administrator can change these permissions: ${blocked.join(', ')}.`
    );
  }

  const toAdd = [...requested].filter((k) => !currentSet.has(k));
  const toRemove = current.filter((k) => !requested.has(k));
  const now = new Date().toISOString();

  for (const key of toRemove) {
    const { error } = await supabase
      .from('faculty_permissions')
      .update({ revoked_at: now })
      .eq('faculty_user_id', targetId)
      .eq('permission_key', key)
      .is('revoked_at', null);
    if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not revoke the permission.');
    await logAudit(c, user.id, 'REVOKE_PERMISSION', 'faculty_permissions', targetId, { permission: key, faculty: target.name }, { permission: key, faculty: target.name, revoked: true }, '', {
      targetLabel: target.name,
      permissionResult: actorIsAdmin ? 'Allowed: administrator' : 'Allowed: faculty.permissions.manage or admin.access.manage',
      dbResult: 'Permission row updated (revoked_at set)'
    });
  }
  for (const key of toAdd) {
    const { error } = await supabase.from('faculty_permissions').insert({
      faculty_user_id: targetId,
      permission_key: key,
      granted_by: user.id
    });
    if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not grant the permission.');
    await logAudit(c, user.id, 'GRANT_PERMISSION', 'faculty_permissions', targetId, null, { permission: key, faculty: target.name }, '', {
      targetLabel: target.name,
      permissionResult: actorIsAdmin ? 'Allowed: administrator' : 'Allowed: faculty.permissions.manage or admin.access.manage',
      dbResult: 'Permission row inserted'
    });
  }

  return c.json({ success: true, permissions: await getGrantedPermissions(env, targetId) });
});

export default permissions;
