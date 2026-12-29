import type { Context } from 'hono';
import { deriveAuditSeverity, deriveAuditStatus, changedFieldNames, type AuditSeverity, type AuditStatus } from '@cii/shared';
import { getSupabase } from './db';
import type { Env } from '../config';

// Never copy secrets or large image data into the audit trail.
const SENSITIVE_KEYS = new Set([
  'mfa_secret',
  'mfa_recovery_codes',
  'temp_password_digest',
  'temp_password_cipher',
  'password',
  'initialPassword',
  'temporaryPassword',
  'access_token',
  'refresh_token',
  'accessToken',
  'refreshToken',
  'token',
  'secret',
  'api_key',
  'authorization',
  'avatar_url'
]);

export function sanitizeAudit(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value ?? null;
  const clone: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of SENSITIVE_KEYS) delete clone[key];
  return clone;
}

export interface AuditExtra {
  timeline?: Array<Record<string, unknown>>;
  permissionResult?: string;
  dbResult?: string;
  error?: string;
  status?: AuditStatus;
  severity?: AuditSeverity;
  targetLabel?: string;
  changedFields?: string[];
}

type AuditSource = Env | Context<{ Bindings: Env }>;

function isContext(source: AuditSource): source is Context<{ Bindings: Env }> {
  return typeof (source as Context<{ Bindings: Env }>).get === 'function' && 'req' in source;
}

/**
 * Append one audit record. Pass the Hono context (preferred) so request
 * metadata, actor role, timing and correlation ID are filled in automatically.
 * A plain Env still works for background jobs.
 */
export async function logAudit(
  source: AuditSource,
  actorId: string,
  action: string,
  entity: string,
  entityId: string,
  before: unknown = null,
  after: unknown = null,
  ipHash: string = '',
  extra: AuditExtra = {}
): Promise<void> {
  let env: Env;
  let requestId: string | null = null;
  let actorRole: string | null = null;
  let actorName: string | null = null;
  let method: string | null = null;
  let endpoint: string | null = null;
  let durationMs: number | null = null;
  let ipAddress: string | null = null;
  let userAgent: string | null = null;

  if (isContext(source)) {
    env = source.env;
    const ctx = source as unknown as {
      get: (key: string) => unknown;
      req: { method: string; url: string; header: (name: string) => string | undefined };
    };
    requestId = (ctx.get('requestId') as string | undefined) || crypto.randomUUID();
    const profile = ctx.get('profile') as { role?: string; name?: string } | undefined;
    actorRole = profile?.role || null;
    actorName = profile?.name || null;
    method = ctx.req.method;
    try {
      endpoint = new URL(ctx.req.url).pathname;
    } catch {
      endpoint = null;
    }
    ipAddress = ctx.req.header('CF-Connecting-IP') || null;
    userAgent = (ctx.req.header('User-Agent') || '').slice(0, 400) || null;
    const startedAt = ctx.get('startedAt') as number | undefined;
    if (typeof startedAt === 'number') durationMs = Math.max(0, Date.now() - startedAt);
  } else {
    env = source;
  }

  const safeAfter = sanitizeAudit(after) as Record<string, unknown> | null;
  const safeBefore = sanitizeAudit(before) as Record<string, unknown> | null;
  const status = extra.status || deriveAuditStatus(action, safeAfter);
  const severity = extra.severity || deriveAuditSeverity(action, status);
  const errorText =
    extra.error ||
    (safeAfter && typeof safeAfter.error === 'string' && safeAfter.error) ||
    (safeAfter && typeof safeAfter.reason === 'string' && safeAfter.reason) ||
    null;
  const changed =
    extra.changedFields && extra.changedFields.length > 0
      ? extra.changedFields
      : changedFieldNames(safeBefore, safeAfter);

  const supabase = getSupabase(env);
  await supabase.from('audit_logs').insert({
    actor_id: actorId || null,
    action,
    entity,
    entity_id: entityId || '',
    before: safeBefore,
    after: safeAfter,
    ip_hash: ipHash || '00000000000000000000000000000000',
    status,
    severity,
    request_id: requestId,
    actor_role: actorRole,
    actor_name: actorName,
    target_label: extra.targetLabel || (entityId ? String(entityId).slice(0, 120) : null),
    http_method: method,
    endpoint,
    duration_ms: durationMs,
    ip_address: ipAddress,
    user_agent: userAgent,
    error_message: errorText ? String(errorText).slice(0, 1000) : null,
    permission_result: extra.permissionResult || null,
    db_result: extra.dbResult || null,
    timeline: extra.timeline || [],
    changed_fields: changed.length > 0 ? changed : []
  });
}
