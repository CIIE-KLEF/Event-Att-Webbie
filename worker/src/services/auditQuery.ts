import { deriveAuditSeverity, deriveAuditStatus, type AuditStatus } from '@cii/shared';
import { getSupabase } from './db';
import type { Env } from '../config';

export interface AuditQueryParams {
  limit: number;
  page: number;
  q?: string;
  action?: string;
  module?: string;
  status?: AuditStatus;
  severity?: 'info' | 'warning' | 'error';
  actor?: string;
  actorId?: string;
  role?: 'student' | 'faculty' | 'admin' | 'system';
  from?: string;
  to?: string;
  sort?: 'newest' | 'oldest';
  attention?: 'true' | 'false';
}

export interface AuditListResult {
  data: Array<Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
}

function cleanTerm(value: string): string {
  return value.replace(/[%,()]/g, ' ').trim();
}

/** Shared, filtered audit log query used by the admin page and "My logs". */
export async function queryAuditLogs(
  env: Env,
  params: AuditQueryParams,
  fixedActorId?: string
): Promise<AuditListResult> {
  const supabase = getSupabase(env);
  const pageSize = params.limit;
  const page = params.page;
  const fromOffset = (page - 1) * pageSize;

  const empty: AuditListResult = { data: [], total: 0, page, pageSize, totalPages: 0, hasMore: false };

  let query = supabase
    .from('audit_logs')
    .select('*, profiles:actor_id(id, name, role, email)', { count: 'exact' });

  if (fixedActorId) {
    query = query.eq('actor_id', fixedActorId);
  }

  const statusFilter = params.status;

  let actorIds: string[] | null = null;
  let noActorMatch = false;

  if (params.actorId) actorIds = [params.actorId];

  if (params.role === 'system') {
    query = query.is('actor_id', null);
  } else if (params.role) {
    const { data: people } = await supabase.from('profiles').select('id').eq('role', params.role).limit(1000);
    const found = (people ?? []).map((p) => p.id as string);
    actorIds = actorIds ? actorIds.filter((id) => found.includes(id)) : found;
    if (actorIds.length === 0) noActorMatch = true;
  }

  if (params.actor) {
    const term = cleanTerm(params.actor);
    if (term) {
      const { data: people } = await supabase
        .from('profiles')
        .select('id')
        .or(`name.ilike.%${term}%,email.ilike.%${term}%`)
        .limit(500);
      const found = (people ?? []).map((p) => p.id as string);
      actorIds = actorIds ? actorIds.filter((id) => found.includes(id)) : found;
      if (actorIds.length === 0) noActorMatch = true;
    }
  }

  if (noActorMatch) return empty;
  if (actorIds) query = query.in('actor_id', actorIds);

  if (params.action) query = query.eq('action', params.action);
  if (params.module) query = query.eq('entity', params.module);
  if (statusFilter) query = query.eq('status', statusFilter);
  if (params.attention === 'true') query = query.in('status', ['failed', 'needs_attention']);
  if (params.severity) query = query.eq('severity', params.severity);

  if (params.from) {
    const date = new Date(params.from);
    if (!Number.isNaN(date.getTime())) query = query.gte('created_at', date.toISOString());
  }
  if (params.to) {
    const date = new Date(params.to);
    if (!Number.isNaN(date.getTime())) {
      // A plain date (YYYY-MM-DD) includes the whole day.
      if (/^\d{4}-\d{2}-\d{2}$/.test(params.to)) date.setUTCHours(23, 59, 59, 999);
      query = query.lte('created_at', date.toISOString());
    }
  }

  if (params.q) {
    const term = cleanTerm(params.q);
    if (term) {
      query = query.or(
        `action.ilike.%${term}%,entity.ilike.%${term}%,entity_id.ilike.%${term}%,target_label.ilike.%${term}%,error_message.ilike.%${term}%,actor_name.ilike.%${term}%`
      );
    }
  }

  query = query.order('created_at', { ascending: params.sort === 'oldest' }).range(fromOffset, fromOffset + pageSize - 1);

  const { data, error, count } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []).map((row) => {
    const join = (row as { profiles?: { id?: string; name?: string; role?: string; email?: string } | null }).profiles;
    const { profiles: _profiles, ...rest } = row as Record<string, unknown>;
    const status = ((rest.status as AuditStatus | null) || deriveAuditStatus(String(rest.action || ''), rest.after)) as AuditStatus;
    return {
      ...rest,
      status,
      severity: (rest.severity as string | null) || deriveAuditSeverity(String(rest.action || ''), status),
      actor_name: (rest.actor_name as string | null) || join?.name || null,
      actor_role: (rest.actor_role as string | null) || join?.role || null,
      actor_email: join?.email || null
    };
  });

  const total = count ?? rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return {
    data: rows,
    total,
    page,
    pageSize,
    totalPages,
    hasMore: fromOffset + rows.length < total
  };
}
