import { getSupabase } from './db';
import type { Env } from '../config';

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
    before,
    after,
    ip_hash: ipHash || '00000000000000000000000000000000'
  });
}
