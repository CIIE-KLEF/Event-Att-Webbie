import { describe, it, expect } from 'vitest';
import {
  eventCapabilities,
  blockedPrivilegedChanges,
  secondaryAdminEditBlock,
  hasPermissionKey
} from '../shared/src/rbac';
import { deriveAuditStatus, deriveAuditSeverity, changedFieldNames, auditActionLabel } from '../shared/src/audit';
import {
  PERMISSION_KEYS,
  PERMISSION_GROUPS,
  PERMISSION_LABELS,
  ADMIN_ONLY_PERMISSIONS
} from '../shared/src/types';

describe('Granular permission catalog', () => {
  it('has a label for every key and lists each key in exactly one group', () => {
    for (const key of PERMISSION_KEYS) {
      expect(PERMISSION_LABELS[key]).toBeTruthy();
    }
    const grouped = PERMISSION_GROUPS.flatMap((group) => group.keys);
    expect(grouped.sort()).toEqual([...PERMISSION_KEYS].sort());
  });

  it('has separate own and all keys for view, edit and delete', () => {
    for (const action of ['view', 'edit', 'delete']) {
      expect(PERMISSION_KEYS).toContain(`events.${action}.own`);
      expect(PERMISSION_KEYS).toContain(`events.${action}.all`);
    }
    expect(PERMISSION_KEYS).toContain('events.review');
    expect(PERMISSION_KEYS).toContain('events.approve');
    expect(PERMISSION_KEYS).toContain('events.reject');
    expect(PERMISSION_KEYS).toContain('events.export');
  });

  it('no longer offers the old basic event keys', () => {
    expect(PERMISSION_KEYS as readonly string[]).not.toContain('events.view');
    expect(PERMISSION_KEYS as readonly string[]).not.toContain('events.edit');
    expect(PERMISSION_KEYS as readonly string[]).not.toContain('events.delete');
  });

  it('never gives students any permission, even when keys are listed', () => {
    expect(hasPermissionKey('student', [...PERMISSION_KEYS], 'events.view.all')).toBe(false);
    expect(hasPermissionKey('faculty', ['events.view.own'], 'events.view.all')).toBe(false);
    expect(hasPermissionKey('admin', [], 'admin.logs.view')).toBe(true);
  });
});

describe('Own versus all event capabilities', () => {
  const me = 'faculty-1';
  const mine = me;
  const other = 'faculty-2';

  it('view-own shows and opens only the user events', () => {
    const caps = eventCapabilities('faculty', ['events.view.own'], me);
    expect(caps.canViewList).toBe(true);
    expect(caps.canViewEvent(mine)).toBe(true);
    expect(caps.canViewEvent(other)).toBe(false);
  });

  it('view-all shows every event in the management list', () => {
    const caps = eventCapabilities('faculty', ['events.view.all'], me);
    expect(caps.viewAll).toBe(true);
    expect(caps.canViewEvent(other)).toBe(true);
  });

  it('edit-own and delete-own act only on the user events', () => {
    const caps = eventCapabilities('faculty', ['events.edit.own', 'events.delete.own'], me);
    expect(caps.canEdit(mine)).toBe(true);
    expect(caps.canEdit(other)).toBe(false);
    expect(caps.canDelete(mine)).toBe(true);
    expect(caps.canDelete(other)).toBe(false);
  });

  it('edit-all and delete-all act on any event', () => {
    const caps = eventCapabilities('faculty', ['events.edit.all', 'events.delete.all'], me);
    expect(caps.canEdit(other)).toBe(true);
    expect(caps.canDelete(other)).toBe(true);
  });

  it('create is separate from edit', () => {
    expect(eventCapabilities('faculty', ['events.edit.all'], me).canCreate).toBe(false);
    expect(eventCapabilities('faculty', ['events.create'], me).canCreate).toBe(true);
  });

  it('admins and students are handled correctly', () => {
    const admin = eventCapabilities('admin', [], 'admin-1');
    expect(admin.canViewList).toBe(true);
    expect(admin.canCreate).toBe(true);
    expect(admin.canEdit(other)).toBe(true);
    expect(admin.canDelete(other)).toBe(true);
    const student = eventCapabilities('student', ['events.view.all'], 's1');
    expect(student.canViewList).toBe(false);
    expect(student.canCreate).toBe(false);
    expect(student.canViewEvent(other)).toBe(false);
  });
});

describe('Second administrator limits', () => {
  it('blocks a second administrator from changing admin-only keys', () => {
    const blocked = blockedPrivilegedChanges('faculty', [], ['admin.logs.view', 'events.view.all']);
    expect(blocked).toEqual(['admin.logs.view']);
    expect(blockedPrivilegedChanges('faculty', ['admin.logs.view'], ['events.view.all'])).toEqual(['admin.logs.view']);
  });

  it('allows the primary administrator to change any key', () => {
    expect(blockedPrivilegedChanges('admin', [], [...ADMIN_ONLY_PERMISSIONS])).toEqual([]);
  });

  it('blocks a second administrator from editing the primary admin or changing roles', () => {
    expect(secondaryAdminEditBlock('faculty', 'admin', false)).toMatch(/protected/i);
    expect(secondaryAdminEditBlock('faculty', 'student', true)).toMatch(/role/i);
    expect(secondaryAdminEditBlock('faculty', 'faculty', false)).toBeNull();
    expect(secondaryAdminEditBlock('admin', 'admin', true)).toBeNull();
  });
});

describe('Audit helpers', () => {
  it('derives status from the action and the recorded data', () => {
    expect(deriveAuditStatus('EVENT_IMPORT', { status: 'needs_attention' })).toBe('needs_attention');
    expect(deriveAuditStatus('CREATE_FACULTY_FAILED', null)).toBe('failed');
    expect(deriveAuditStatus('UPDATE_PROFILE', { error: 'Database refused the row' })).toBe('failed');
    expect(deriveAuditStatus('LOGIN_SUCCESS', {})).toBe('success');
  });

  it('derives severity', () => {
    expect(deriveAuditSeverity('CREATE_FACULTY_FAILED', 'failed')).toBe('error');
    expect(deriveAuditSeverity('EVENT_IMPORT', 'needs_attention')).toBe('warning');
    expect(deriveAuditSeverity('REVOKE_PERMISSION', 'success')).toBe('warning');
    expect(deriveAuditSeverity('EVENT_CREATED', 'success')).toBe('info');
  });

  it('lists changed fields and ignores update metadata', () => {
    expect(changedFieldNames({ name: 'A', role: 'student', updated_at: '1' }, { name: 'B', role: 'student', updated_at: '2' })).toEqual(['name']);
    expect(changedFieldNames(null, { name: 'A' })).toEqual([]);
  });

  it('labels actions for the log table', () => {
    expect(auditActionLabel('CREATE_FACULTY_FAILED')).toBe('Create Faculty Failed');
  });
});
