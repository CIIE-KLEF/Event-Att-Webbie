import { getSupabase } from './db';
import type { Env } from '../config';

// Never copy secrets or large image data into the audit trail.
const SENSITIVE_KEYS = new Set([
  'mfa_secret',
  'mfa_recovery_codes',
  'temp_password_digest',
  'temp_password_cipher',
  'password',
  'avatar_url'
]);

export function sanitizeAudit(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value ?? null;
  const clone: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of SENSITIVE_KEYS) delete clone[key];
  return clone;
}

export async function logAudit(
  env: Env,
  actorId: string,
  action: string,
  entity: string,
  entityId: string,
  before: unknown = null,
  after: unknown = null,
  ipHash: string = ''
): Promise<void> {
  const supabase = getSupabase(env);
  await supabase.from('audit_logs').insert({
    actor_id: actorId,
    action,
    entity,
    entity_id: entityId,
    before: sanitizeAudit(before),
    after: sanitizeAudit(after),
    ip_hash: ipHash || '00000000000000000000000000000000'
  });
}
