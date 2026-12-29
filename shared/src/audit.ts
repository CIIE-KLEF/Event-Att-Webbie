import type { AuditSeverity, AuditStatus } from './types';

// Pure audit helpers. The Worker writes these values; the log page reads them.

export function deriveAuditStatus(action: string, after: unknown): AuditStatus {
  const body = after && typeof after === 'object' && !Array.isArray(after) ? (after as Record<string, unknown>) : {};
  if (body.status === 'needs_attention') return 'needs_attention';
  if (typeof body.error === 'string' && body.error.trim().length > 0) return 'failed';
  if (body.status === 'failed') return 'failed';
  if (/(FAIL|ERROR|DENIED)/i.test(action)) return 'failed';
  return 'success';
}

export function deriveAuditSeverity(action: string, status: AuditStatus): AuditSeverity {
  if (status === 'failed') return 'error';
  if (status === 'needs_attention') return 'warning';
  if (/(REMOVE|DELETE|ROLE|PERMISSION|GRANT|REVOKE|RESET|ACCESS|PROTECTED|MFA)/i.test(action)) return 'warning';
  return 'info';
}

const IGNORED_FIELDS = new Set(['updated_at', 'updated_by', 'created_at']);

/** Field names whose value changed between the previous and the new record. */
export function changedFieldNames(before: unknown, after: unknown): string[] {
  if (!before || typeof before !== 'object' || !after || typeof after !== 'object') return [];
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (IGNORED_FIELDS.has(key)) continue;
    if (JSON.stringify(b[key] ?? null) !== JSON.stringify(a[key] ?? null)) changed.push(key);
  }
  return changed.sort();
}

/** Human-readable action name for the log table. */
export function auditActionLabel(action: string): string {
  return action
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
