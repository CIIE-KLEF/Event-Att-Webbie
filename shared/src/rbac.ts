import { ADMIN_ONLY_PERMISSIONS, type PermissionKey } from './types';

// Pure role and permission rules shared by the Worker, the browser and tests.
// Hiding buttons is never the security boundary: the Worker checks these too.

export function isAdminRole(role: string | null | undefined): boolean {
  return role === 'admin';
}

export function hasPermissionKey(
  role: string | null | undefined,
  permissions: string[] | null | undefined,
  key: PermissionKey
): boolean {
  if (role === 'admin') return true;
  if (role !== 'faculty') return false;
  return (permissions || []).includes(key);
}

export function hasAnyPermissionKey(
  role: string | null | undefined,
  permissions: string[] | null | undefined,
  keys: PermissionKey[]
): boolean {
  if (role === 'admin') return true;
  return keys.some((key) => hasPermissionKey(role, permissions, key));
}

export interface EventCapabilities {
  /** See every event in the management list. */
  viewAll: boolean;
  /** See the management list at all (own events or all events). */
  canViewList: boolean;
  /** View one event, including drafts. */
  canViewEvent: (createdBy: string | null | undefined) => boolean;
  canCreate: boolean;
  canEdit: (createdBy: string | null | undefined) => boolean;
  canDelete: (createdBy: string | null | undefined) => boolean;
}

/** Own keys act only on the actor's events; all keys act on every event. */
export function eventCapabilities(
  role: string | null | undefined,
  permissions: string[] | null | undefined,
  userId: string | null | undefined
): EventCapabilities {
  const admin = role === 'admin';
  const granted = new Set(role === 'faculty' ? permissions || [] : admin ? ADMIN_ONLY_PERMISSIONS : []);
  const viewAll = admin || granted.has('events.view.all');
  const viewOwn = admin || granted.has('events.view.own');
  const editAll = admin || granted.has('events.edit.all');
  const editOwn = admin || granted.has('events.edit.own');
  const deleteAll = admin || granted.has('events.delete.all');
  const deleteOwn = admin || granted.has('events.delete.own');
  const isOwner = (createdBy: string | null | undefined) => !!userId && !!createdBy && createdBy === userId;

  return {
    viewAll: admin ? true : viewAll,
    canViewList: admin ? true : viewAll || viewOwn,
    canViewEvent: (createdBy) => (admin ? true : viewAll || (viewOwn && isOwner(createdBy))),
    canCreate: admin ? true : granted.has('events.create'),
    canEdit: (createdBy) => (admin ? true : editAll || (editOwn && isOwner(createdBy))),
    canDelete: (createdBy) => (admin ? true : deleteAll || (deleteOwn && isOwner(createdBy)))
  };
}

/** Keys that a non-administrator is not allowed to add or remove. */
export function blockedPrivilegedChanges(
  actorRole: string | null | undefined,
  current: string[],
  requested: string[]
): PermissionKey[] {
  if (actorRole === 'admin') return [];
  const cur = new Set(current);
  const req = new Set(requested);
  return ADMIN_ONLY_PERMISSIONS.filter((key) => cur.has(key) !== req.has(key));
}

/**
 * A second administrator can manage accounts, but never the primary
 * administrator account and never roles. Returns a reason when blocked.
 */
export function secondaryAdminEditBlock(
  actorRole: string | null | undefined,
  targetRole: string | null | undefined,
  changesRole: boolean
): string | null {
  if (actorRole === 'admin') return null;
  if (targetRole === 'admin') return 'The primary administrator account is protected.';
  if (changesRole) return 'Only an administrator can change a role.';
  return null;
}
