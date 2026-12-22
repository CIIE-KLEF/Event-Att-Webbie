import type { Env } from '../config';
import { getSupabase } from './db';
import { sendEmail } from './notification';

const DAY_MS = 24 * 60 * 60 * 1000;
// Only events that ended in the last week are reminded. This stops the first
// run from emailing every old request the feature has never seen.
const LOOKBACK_DAYS = 7;

// Calendar date (YYYY-MM-DD) in India time, the portal's time zone.
function istDate(offsetDays = 0): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000 + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);
}

// Emails each student whose approved event has ended and has no proof yet.
// Each request is reminded once; the send time is stored on the request.
export async function sendProofReminders(env: Env): Promise<{ sent: number; skipped: number }> {
  const supabase = getSupabase(env);
  const { data, error } = await supabase
    .from('event_requests')
    .select('id, event_name, end_date, student:profiles!student_id(email, name)')
    .in('status', ['Approved', 'Proof Pending'])
    .is('deleted_at', null)
    .is('proof_reminder_sent_at', null)
    .gte('end_date', istDate(-LOOKBACK_DAYS))
    .lt('end_date', istDate());
  if (error) throw new Error(`proof reminder query failed: ${error.message}`);

  const ended = (data ?? []) as unknown as Array<{
    id: string;
    event_name: string;
    end_date: string;
    student: { email: string | null; name: string | null } | null;
  }>;
  if (ended.length === 0) return { sent: 0, skipped: 0 };

  // Requests that already have an event proof are not reminded.
  const { data: proofs } = await supabase
    .from('documents')
    .select('request_id')
    .eq('request_type', 'event')
    .eq('category', 'event_proof')
    .is('deleted_at', null)
    .in('request_id', ended.map((r) => r.id));
  const hasProof = new Set((proofs ?? []).map((p) => p.request_id as string));

  let sent = 0;
  let skipped = 0;
  for (const r of ended) {
    if (hasProof.has(r.id) || !r.student?.email) {
      skipped++;
      continue;
    }
    const name = escapeHtml(r.student.name || 'there');
    const eventName = escapeHtml(r.event_name);
    const link = `${env.APP_URL || 'https://ciie-portal.pages.dev'}/event/${r.id}`;
    const ok = await sendEmail(
      env,
      r.student.email,
      `Please upload the proof for "${r.event_name}"`,
      `<p>Hi ${name},</p>` +
        `<p>Your event <strong>${eventName}</strong> ended on ${escapeHtml(r.end_date)}. ` +
        `Please upload the participation proof (PDF, JPG or PNG, up to 3 MB) in the portal.</p>` +
        `<p><a href="${link}">Open the request</a></p>`
    );
    if (!ok) {
      skipped++;
      continue;
    }
    const { error: updateError } = await supabase
      .from('event_requests')
      .update({ proof_reminder_sent_at: new Date().toISOString() })
      .eq('id', r.id);
    if (updateError) console.error(`[proof-reminder] could not mark ${r.id}: ${updateError.message}`);
    sent++;
  }
  return { sent, skipped };
}
