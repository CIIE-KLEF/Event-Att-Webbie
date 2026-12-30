import { describe, it, expect, vi, beforeEach } from 'vitest';

// In-memory database that understands the query shapes the reminder service uses.
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, any>>>,
  emailOk: true,
  emails: [] as string[]
}));

vi.mock('../worker/src/services/db', () => ({
  getSupabase: () => ({ from: (table: string) => builder(table) })
}));
vi.mock('../worker/src/services/notification', () => ({
  sendEmail: async (_env: unknown, to: string) => {
    db.emails.push(to);
    return db.emailOk;
  }
}));

type Filter = (row: Record<string, any>) => boolean;

function builder(table: string) {
  const state: {
    op: 'select' | 'update' | 'upsert' | 'insert';
    payload?: any;
    filters: Filter[];
    returning: boolean;
    limit?: number;
    onConflict?: string;
    ignoreDuplicates?: boolean;
  } = { op: 'select', filters: [], returning: false };
  const rows = () => db.tables[table] || (db.tables[table] = []);
  const matches = () => rows().filter((r) => state.filters.every((f) => f(r)));

  const chain: any = {
    select: () => {
      if (state.op !== 'select') state.returning = true;
      return chain;
    },
    eq: (c: string, v: unknown) => ((state.filters.push((r) => r[c] === v)), chain),
    in: (c: string, v: unknown[]) => ((state.filters.push((r) => v.includes(r[c]))), chain),
    is: (c: string, v: unknown) => ((state.filters.push((r) => (r[c] ?? null) === v)), chain),
    gte: (c: string, v: string) => ((state.filters.push((r) => r[c] >= v)), chain),
    lt: (c: string, v: string) => ((state.filters.push((r) => r[c] < v)), chain),
    lte: (c: string, v: string) => ((state.filters.push((r) => r[c] <= v)), chain),
    order: () => chain,
    limit: (n: number) => ((state.limit = n), chain),
    update: (p: Record<string, unknown>) => ((state.op = 'update'), (state.payload = p), chain),
    upsert: (p: Record<string, unknown>[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
      state.op = 'upsert';
      state.payload = p;
      state.onConflict = opts?.onConflict;
      state.ignoreDuplicates = opts?.ignoreDuplicates;
      return chain;
    },
    insert: (p: Record<string, unknown>) => ((state.op = 'insert'), (state.payload = p), chain),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      let result: { data: any; error: any };
      if (state.op === 'select') {
        let data = matches();
        if (table === 'event_requests') {
          data = data.map((r) => ({ ...r, student: (db.tables.profiles || []).find((p) => p.id === r.student_id) || null }));
        }
        if (state.limit !== undefined) data = data.slice(0, state.limit);
        result = { data: data.map((r) => ({ ...r })), error: null };
      } else if (state.op === 'update') {
        const hit = matches();
        hit.forEach((r) => Object.assign(r, state.payload));
        result = { data: state.returning ? hit.map((r) => ({ id: r.id })) : null, error: null };
      } else if (state.op === 'upsert') {
        const inserted: Array<Record<string, any>> = [];
        for (const p of state.payload as Array<Record<string, any>>) {
          const existing = rows().find((r) => r[state.onConflict || 'id'] === p[state.onConflict || 'id']);
          if (existing) continue;
          const row = { id: `${table}-${rows().length + 1}`, ...p };
          rows().push(row);
          inserted.push(row);
        }
        result = { data: inserted.map((r) => ({ id: r.id })), error: null };
      } else {
        const dup = table === 'notifications' && rows().some((r) => r.dedupe_key === state.payload.dedupe_key);
        if (dup) result = { data: null, error: { code: '23505', message: 'duplicate' } };
        else {
          rows().push({ id: `${table}-${rows().length + 1}`, ...state.payload });
          result = { data: null, error: null };
        }
      }
      return Promise.resolve(result).then(resolve, reject);
    }
  };
  return chain;
}

import { sendProofReminders } from '../worker/src/services/proofReminder';

const env = { RATE_LIMITS: {} } as never;
const at = (ymd: string, hour = 9) => new Date(`${ymd}T${String(hour).padStart(2, '0')}:00:00+05:30`);

function seed(opts: { proof?: boolean; status?: string; studentStatus?: string; email?: string | null } = {}) {
  db.tables = {
    profiles: [
      { id: 's1', role: 'student', status: opts.studentStatus ?? 'active', email: opts.email === undefined ? 'a@kl.edu' : opts.email, name: 'Asha', phone: '9876543210' }
    ],
    event_requests: [
      { id: 'r1', event_name: 'Hackathon', end_date: '2026-12-29', status: opts.status ?? 'Approved', deleted_at: null, student_id: 's1' }
    ],
    documents: opts.proof ? [{ request_id: 'r1', request_type: 'event', category: 'event_proof', deleted_at: null }] : [],
    notification_deliveries: [],
    notifications: []
  };
  db.emails = [];
  db.emailOk = true;
}

describe('proof reminders', () => {
  beforeEach(() => seed());

  it('creates one in-app reminder the day after the event ends, and none on other days', async () => {
    const day1 = await sendProofReminders({ ...env } as never, at('2026-12-30'));
    expect(day1.enqueued).toBe(1);
    expect(day1.sent.in_app).toBe(1);
    expect(db.tables.notifications[0]).toMatchObject({ user_id: 's1', type: 'proof_reminder', link: '/event/r1' });

    const day2 = await sendProofReminders({} as never, at('2025-12-31'));
    expect(day2.enqueued).toBe(0);
  });

  it('does not send the same reminder twice when the job runs again the same day', async () => {
    await sendProofReminders({} as never, at('2026-12-30'));
    const again = await sendProofReminders({} as never, at('2026-12-30', 20));
    expect(again.sent.in_app).toBe(0);
    expect(db.tables.notifications).toHaveLength(1);
    expect(db.tables.notification_deliveries).toHaveLength(1);
  });

  it('sends nothing once the proof is uploaded', async () => {
    db.tables.documents.push({ request_id: 'r1', request_type: 'event', category: 'event_proof', deleted_at: null });
    const run = await sendProofReminders({} as never, at('2026-12-30'));
    expect(run.enqueued).toBe(0);
    expect(db.tables.notifications).toHaveLength(0);
  });

  it('skips rejected requests and inactive students', async () => {
    seed({ status: 'Rejected' });
    expect((await sendProofReminders({} as never, at('2026-12-30'))).enqueued).toBe(0);
    seed({ studentStatus: 'suspended' });
    expect((await sendProofReminders({} as never, at('2026-12-30'))).enqueued).toBe(0);
  });

  it('cancels a queued reminder if the proof arrives before it is sent', async () => {
    await sendProofReminders({} as never, at('2026-12-30'));
    db.tables.notification_deliveries[0].status = 'pending';
    db.tables.notification_deliveries[0].next_attempt_at = '2000-01-01T00:00:00Z';
    db.tables.documents.push({ request_id: 'r1', request_type: 'event', category: 'event_proof', deleted_at: null });
    const run = await sendProofReminders({} as never, at('2026-12-30', 12));
    expect(run.cancelled).toBeGreaterThan(0);
    expect(db.tables.notifications).toHaveLength(1);
  });

  it('retries email with backoff, then gives up after the attempt limit', async () => {
    const e = { ...env, FEATURE_EMAIL_NOTIFICATIONS: 'true', RESEND_API_KEY: 'x' } as never;
    db.emailOk = false;
    const first = await sendProofReminders(e, at('2026-12-30'));
    expect(first.retried).toBe(1);
    const emailRow = db.tables.notification_deliveries.find((r) => r.channel === 'email')!;
    expect(emailRow.status).toBe('retry');
    expect(emailRow.attempts).toBe(1);
    const due = Date.parse(emailRow.next_attempt_at);
    expect(due - Date.parse('2026-12-30T03:30:00Z')).toBeGreaterThanOrEqual(60_000);

    for (let i = 0; i < 6; i++) {
      emailRow.next_attempt_at = '2000-01-01T00:00:00Z';
      await sendProofReminders(e, at('2026-12-30', 10 + i));
    }
    expect(emailRow.status).toBe('failed');
    expect(emailRow.attempts).toBe(5);
  });

  it('sends email once it is enabled and succeeds, without a second send later', async () => {
    const e = { ...env, FEATURE_EMAIL_NOTIFICATIONS: 'true', RESEND_API_KEY: 'x' } as never;
    const run = await sendProofReminders(e, at('2026-12-30'));
    expect(run.sent.email).toBe(1);
    expect(db.emails).toEqual(['a@kl.edu']);
    await sendProofReminders(e, at('2026-12-30', 18));
    expect(db.emails).toHaveLength(1);
  });

  it('keeps the feature dark when email is off: no email rows and no SMS rows', async () => {
    await sendProofReminders({ FEATURE_EMAIL_NOTIFICATIONS: 'false' } as never, at('2026-12-30'));
    expect(db.tables.notification_deliveries.map((r) => r.channel)).toEqual(['in_app']);
  });
});
