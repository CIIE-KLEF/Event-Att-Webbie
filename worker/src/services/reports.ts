import { getSupabase } from './db';
import type { Env } from '../config';

// Report rows for Excel downloads. Only the fields a report needs are read.
const REPORT_LIMIT = 5000;

export async function studentRows(env: Env, counsellorId?: string) {
  const supabase = getSupabase(env);
  let query = supabase
    .from('profiles')
    .select('name, email, dept, student_id, year, phone, team_name, status, counsellor_id, created_at')
    .eq('role', 'student')
    .order('name', { ascending: true })
    .limit(REPORT_LIMIT);
  if (counsellorId) query = query.eq('counsellor_id', counsellorId);
  const { data } = await query;
  const people = (data || []) as Array<Record<string, string | null>>;

  const counsellorIds = [...new Set(people.map((p) => p.counsellor_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (counsellorIds.length) {
    const { data: cs } = await supabase.from('profiles').select('id, name, display_name').in('id', counsellorIds);
    for (const c of cs || []) names.set(c.id, (c.display_name as string) || (c.name as string));
  }

  return people.map((p) => ({
    Name: p.name,
    Email: p.email,
    Branch: p.dept,
    'Student ID': p.student_id,
    Year: p.year,
    Phone: p.phone,
    Team: p.team_name,
    Counsellor: p.counsellor_id ? names.get(p.counsellor_id) || '' : '',
    Status: p.status,
    'Joined on': p.created_at ? String(p.created_at).slice(0, 10) : ''
  }));
}

export async function approvalRows(env: Env, approverId?: string) {
  const supabase = getSupabase(env);
  let query = supabase
    .from('approvals')
    .select('request_type, request_id, approver_id, approver_role, decision, comment, decided_at')
    .order('decided_at', { ascending: false })
    .limit(REPORT_LIMIT);
  if (approverId) query = query.eq('approver_id', approverId);
  const { data } = await query;
  const rows = (data || []) as Array<Record<string, string | null>>;
  if (rows.length === 0) return [];

  const eventIds = rows.filter((r) => r.request_type === 'event').map((r) => r.request_id as string);
  const medicalIds = rows.filter((r) => r.request_type === 'medical').map((r) => r.request_id as string);
  const [ev, med] = await Promise.all([
    eventIds.length
      ? supabase.from('event_requests').select('id, event_name, student_id, status').in('id', eventIds)
      : Promise.resolve({ data: [] as Array<Record<string, string>> }),
    medicalIds.length
      ? supabase.from('medical_requests').select('id, reason, student_id, status').in('id', medicalIds)
      : Promise.resolve({ data: [] as Array<Record<string, string>> })
  ]);
  const requests = new Map<string, { title: string; student_id: string; status: string }>();
  for (const r of ev.data || []) requests.set(r.id, { title: r.event_name, student_id: r.student_id, status: r.status });
  for (const r of med.data || []) requests.set(r.id, { title: r.reason, student_id: r.student_id, status: r.status });

  const studentIds = [...new Set([...requests.values()].map((r) => r.student_id))];
  const people = new Map<string, string>();
  const approverIds = [...new Set(rows.map((r) => r.approver_id as string))];
  const ids = [...new Set([...studentIds, ...approverIds])];
  if (ids.length) {
    const { data: ps } = await supabase.from('profiles').select('id, name, display_name').in('id', ids);
    for (const p of ps || []) people.set(p.id, (p.display_name as string) || (p.name as string));
  }

  return rows.map((r) => {
    const req = requests.get(r.request_id as string);
    return {
      'Request type': r.request_type === 'event' ? 'Event permission' : 'Medical leave',
      'Request': req?.title || '',
      'Student': req ? people.get(req.student_id) || '' : '',
      'Request status': req?.status || '',
      'Approver': people.get(r.approver_id as string) || '',
      'Approver role': r.approver_role,
      'Decision': r.decision,
      'Comment': r.comment || '',
      'Decided on': r.decided_at ? String(r.decided_at).replace('T', ' ').slice(0, 16) : ''
    };
  });
}
