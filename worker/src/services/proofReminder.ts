import type { Env } from '../config';
import { getSupabase } from './db';
import { sendEmail } from './notification';
import {
  MAX_REMINDER_ATTEMPTS,
  addDays,
  deliveryKey,
  istDate,
  normalizeIndianMobile,
  parseOffsets,
  reminderSmsText,
  reminderStage,
  retryDelayMs
} from './reminderPolicy';

// Post-event proof reminders. Each reminder is a row in notification_deliveries,
// keyed so it is enqueued once. A daily run sends a bounded batch, re-checks that
// the proof is still missing right before sending, and retries with backoff.

export type ReminderChannel = 'in_app' | 'email' | 'sms';

export type SmsResult = { ok: true; ref: string } | { ok: false; retryable: boolean; error: string };

/** Provider-independent SMS interface. No provider is approved yet; see smsProviderFor. */
export interface SmsProvider {
  name: string;
  send(to: string, text: string, templateId: string | undefined): Promise<SmsResult>;
}

/**
 * Returns the approved SMS provider. None is approved yet, so SMS stays off and no SMS
 * deliveries are created. Wire a provider here only after its DLT sender ID and
 * template are approved and the owner has agreed to the cost.
 */
export function smsProviderFor(_env: Env): SmsProvider | null {
  return null;
}

// Free-tier safety: Resend's free plan allows about 100 emails a day, so stay under it.
const EMAIL_CAP_PER_RUN = 90;
const BATCH_SIZE = 200;
const CLAIM_LEASE_MS = 10 * 60 * 1000;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);
}

interface Student {
  id: string;
  email: string | null;
  name: string | null;
  phone: string | null;
  status: string | null;
  role: string | null;
}

export interface ReminderRunSummary {
  enqueued: number;
  sent: Record<ReminderChannel, number>;
  retried: number;
  failed: number;
  cancelled: number;
  deferredByCap: number;
}

export async function sendProofReminders(env: Env, now: Date = new Date()): Promise<ReminderRunSummary> {
  const supabase = getSupabase(env);
  const summary: ReminderRunSummary = { enqueued: 0, sent: { in_app: 0, email: 0, sms: 0 }, retried: 0, failed: 0, cancelled: 0, deferredByCap: 0 };
  const today = istDate(now);
  const offsets = parseOffsets(env.PROOF_REMINDER_OFFSETS);
  const emailOn = env.FEATURE_EMAIL_NOTIFICATIONS === 'true' && !!env.RESEND_API_KEY;
  const sms = smsProviderFor(env);
  const smsCap = Number(env.SMS_DAILY_CAP || 0);
  const smsOn = !!sms && smsCap > 0;

  // 1. Enqueue reminders that fall due today (days since the event ended is an offset).
  const earliest = addDays(today, -Math.max(...offsets));
  const { data: requests, error } = await supabase
    .from('event_requests')
    .select('id, event_name, end_date, student_id, student:profiles!student_id(id, email, name, phone, status, role)')
    .in('status', ['Approved', 'Proof Pending'])
    .is('deleted_at', null)
    .gte('end_date', earliest)
    .lt('end_date', today);
  if (error) throw new Error(`proof reminder query failed: ${error.message}`);

  const candidates = ((requests ?? []) as unknown as Array<{
    id: string;
    event_name: string;
    end_date: string;
    student_id: string;
    student: Student | null;
  }>).filter((r) => r.student && r.student.role === 'student' && r.student.status === 'active');
  const dueByStage = candidates
    .map((r) => ({ ...r, stage: reminderStage(String(r.end_date).slice(0, 10), today, offsets) }))
    .filter((r): r is typeof r & { stage: number } => r.stage !== null);

  // Requests that already have a proof are never reminded, and open reminders for them are cancelled.
  const proofIds = await requestIdsWithProof(env, dueByStage.map((r) => r.id));
  const dueOpen = dueByStage.filter((r) => !proofIds.has(r.id));
  if (proofIds.size > 0) {
    const { data: cancelled } = await supabase
      .from('notification_deliveries')
      .update({ status: 'cancelled', last_error: 'proof uploaded' })
      .in('request_id', [...proofIds])
      .in('status', ['pending', 'retry'])
      .select('id');
    summary.cancelled += (cancelled ?? []).length;
  }

  const rows: Array<Record<string, unknown>> = [];
  const nowIso = now.toISOString();
  for (const r of dueOpen) {
    const student = r.student as Student;
    const base = { request_id: r.id, student_id: r.student_id, stage: r.stage, status: 'pending', attempts: 0, next_attempt_at: nowIso };
    rows.push({ ...base, channel: 'in_app', dedupe_key: deliveryKey(r.id, r.student_id, r.stage, 'in_app') });
    if (emailOn && student.email) {
      rows.push({ ...base, channel: 'email', dedupe_key: deliveryKey(r.id, r.student_id, r.stage, 'email') });
    }
    if (smsOn && normalizeIndianMobile(student.phone)) {
      rows.push({ ...base, channel: 'sms', dedupe_key: deliveryKey(r.id, r.student_id, r.stage, 'sms') });
    }
  }
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const { data: inserted, error: insertError } = await supabase
      .from('notification_deliveries')
      .upsert(rows.slice(i, i + BATCH_SIZE), { onConflict: 'dedupe_key', ignoreDuplicates: true })
      .select('id');
    if (insertError) throw new Error(`reminder enqueue failed: ${insertError.message}`);
    summary.enqueued += (inserted ?? []).length;
  }

  // 2. Send a bounded batch of due deliveries.
  const { data: due, error: dueError } = await supabase
    .from('notification_deliveries')
    .select('id, request_id, student_id, channel, attempts, dedupe_key, stage')
    .in('status', ['pending', 'retry'])
    .lte('next_attempt_at', nowIso)
    .order('next_attempt_at', { ascending: true })
    .limit(BATCH_SIZE);
  if (dueError) throw new Error(`reminder queue read failed: ${dueError.message}`);
  const queue = (due ?? []) as Array<{ id: string; request_id: string; student_id: string; channel: ReminderChannel; attempts: number; dedupe_key: string; stage: number }>;

  const stillNeeded = await requestIdsWithProof(env, [...new Set(queue.map((q) => q.request_id))]);
  const [students, requests2] = await Promise.all([loadStudents(env, [...new Set(queue.map((q) => q.student_id))]), loadRequests(env, [...new Set(queue.map((q) => q.request_id))])]);

  let emailsSent = 0;
  let smsSent = 0;
  for (const item of queue) {
    const req = requests2.get(item.request_id);
    const student = students.get(item.student_id);
    const reason =
      stillNeeded.has(item.request_id) ? 'proof uploaded' :
      !req || req.deleted_at || !['Approved', 'Proof Pending'].includes(req.status) ? 'request no longer active' :
      !student || student.status !== 'active' ? 'student not active' :
      null;
    if (reason) {
      await supabase.from('notification_deliveries').update({ status: 'cancelled', last_error: reason }).eq('id', item.id);
      summary.cancelled += 1;
      continue;
    }
    if (item.channel === 'email' && emailsSent >= EMAIL_CAP_PER_RUN) { summary.deferredByCap += 1; continue; }
    if (item.channel === 'sms' && smsSent >= smsCap) { summary.deferredByCap += 1; continue; }

    // Claim the row first. A concurrent run that already claimed it changes nothing here.
    const attempt = item.attempts + 1;
    const { data: claimed } = await supabase
      .from('notification_deliveries')
      .update({ attempts: attempt, next_attempt_at: new Date(now.getTime() + CLAIM_LEASE_MS).toISOString() })
      .eq('id', item.id)
      .in('status', ['pending', 'retry'])
      .lte('next_attempt_at', nowIso)
      .select('id');
    if (!claimed || claimed.length === 0) continue;

    const result = await deliver(env, sms, item.channel, item.request_id, item.stage, req!.event_name, req!.end_date, student!, item.student_id);
    if (result.ok) {
      await supabase
        .from('notification_deliveries')
        .update({ status: 'sent', sent_at: new Date().toISOString(), provider_ref: result.ref || null, last_error: null })
        .eq('id', item.id);
      summary.sent[item.channel] += 1;
      if (item.channel === 'email') emailsSent += 1;
      if (item.channel === 'sms') smsSent += 1;
      continue;
    }
    if (result.retryable && attempt < MAX_REMINDER_ATTEMPTS) {
      const nextAt = new Date(now.getTime() + retryDelayMs(attempt)).toISOString();
      await supabase.from('notification_deliveries').update({ status: 'retry', next_attempt_at: nextAt, last_error: result.error }).eq('id', item.id);
      summary.retried += 1;
    } else {
      await supabase.from('notification_deliveries').update({ status: 'failed', last_error: result.error }).eq('id', item.id);
      summary.failed += 1;
    }
  }
  return summary;
}

async function requestIdsWithProof(env: Env, requestIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (requestIds.length === 0) return out;
  const supabase = getSupabase(env);
  for (let i = 0; i < requestIds.length; i += 100) {
    const { data } = await supabase
      .from('documents')
      .select('request_id')
      .eq('request_type', 'event')
      .eq('category', 'event_proof')
      .is('deleted_at', null)
      .in('request_id', requestIds.slice(i, i + 100));
    for (const p of data ?? []) out.add(p.request_id as string);
  }
  return out;
}

async function loadStudents(env: Env, ids: string[]): Promise<Map<string, Student>> {
  const map = new Map<string, Student>();
  if (ids.length === 0) return map;
  const { data } = await getSupabase(env).from('profiles').select('id, email, name, phone, status, role').in('id', ids);
  for (const s of (data ?? []) as Student[]) map.set(s.id, s);
  return map;
}

async function loadRequests(env: Env, ids: string[]): Promise<Map<string, { event_name: string; end_date: string; status: string; deleted_at: string | null }>> {
  const map = new Map<string, { event_name: string; end_date: string; status: string; deleted_at: string | null }>();
  if (ids.length === 0) return map;
  const { data } = await getSupabase(env).from('event_requests').select('id, event_name, end_date, status, deleted_at').in('id', ids);
  for (const r of data ?? []) {
    map.set(r.id as string, { event_name: r.event_name as string, end_date: String(r.end_date), status: r.status as string, deleted_at: (r.deleted_at as string | null) ?? null });
  }
  return map;
}

async function deliver(
  env: Env,
  sms: SmsProvider | null,
  channel: ReminderChannel,
  requestId: string,
  stage: number,
  eventName: string,
  endDate: string,
  student: Student,
  studentId: string
): Promise<{ ok: true; ref: string } | { ok: false; retryable: boolean; error: string }> {
  const appUrl = env.APP_URL || 'https://hti-portal.pages.dev';
  if (channel === 'in_app') {
    const { error } = await getSupabase(env).from('notifications').insert({
      user_id: studentId,
      type: 'proof_reminder',
      title: `Upload proof for ${eventName}`,
      body: `Your event ${eventName} ended on ${endDate.slice(0, 10)}. Upload the participation proof.`,
      link: `/event/${requestId}`,
      dedupe_key: deliveryKey(requestId, studentId, stage, 'in_app')
    });
    // A duplicate key means this reminder already exists, which is success.
    if (error && (error as { code?: string }).code !== '23505') return { ok: false, retryable: true, error: 'in-app insert failed' };
    return { ok: true, ref: '' };
  }
  if (channel === 'email') {
    if (!student.email) return { ok: false, retryable: false, error: 'no email address' };
    const name = escapeHtml(student.name || 'there');
    const safeName = escapeHtml(eventName);
    const link = `${appUrl}/event/${requestId}`;
    const ok = await sendEmail(
      env,
      student.email,
      `Please upload the proof for "${eventName}"`,
      `<p>Hi ${name},</p><p>Your event <strong>${safeName}</strong> ended on ${escapeHtml(endDate.slice(0, 10))}. Please upload the participation proof (PDF, JPG or PNG, up to 3 MB) in the portal.</p><p><a href="${link}">Open the request</a></p>`
    );
    return ok ? { ok: true, ref: '' } : { ok: false, retryable: true, error: 'email provider did not accept the message' };
  }
  // SMS
  const to = normalizeIndianMobile(student.phone);
  if (!sms) return { ok: false, retryable: false, error: 'no SMS provider approved' };
  if (!to) return { ok: false, retryable: false, error: 'mobile number not valid' };
  const result = await sms.send(to, reminderSmsText(eventName, appUrl), env.SMS_TEMPLATE_ID);
  return result.ok ? { ok: true, ref: result.ref } : { ok: false, retryable: result.retryable, error: result.error };
}
