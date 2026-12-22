import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database: rows for each table, plus a log of what was updated.
const fake = vi.hoisted(() => ({
  events: [] as unknown[],
  proofs: [] as unknown[],
  updates: [] as Array<{ id: string }>,
  emails: [] as string[],
  emailOk: true
}));

vi.mock('../worker/src/services/db', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'in', 'is', 'gte', 'lt', 'eq']) chain[m] = (..._args: unknown[]) => chain;
      chain.update = () => {
        const u: Record<string, unknown> = {};
        u.eq = (_col: string, id: string) => {
          fake.updates.push({ id });
          return Promise.resolve({ data: null, error: null });
        };
        return u;
      };
      chain.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
        const data = table === 'event_requests' ? fake.events : fake.proofs;
        return Promise.resolve({ data, error: null }).then(ok, bad);
      };
      return chain;
    }
  })
}));

vi.mock('../worker/src/services/notification', () => ({
  sendEmail: async (_env: unknown, to: string) => {
    fake.emails.push(to);
    return fake.emailOk;
  }
}));

import { sendProofReminders } from '../worker/src/services/proofReminder';

const env = { SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x', RATE_LIMITS: {} as never, RATE_LIMITER: {} as never } as never;

describe('sendProofReminders', () => {
  beforeEach(() => {
    fake.events = [];
    fake.proofs = [];
    fake.updates = [];
    fake.emails = [];
    fake.emailOk = true;
  });

  it('emails the student of an ended event with no proof and marks it sent', async () => {
    fake.events = [
      { id: 'e1', event_name: 'Hackathon', end_date: '2026-12-14', student: { email: 'a@x.in', name: 'Asha' } }
    ];
    const r = await sendProofReminders(env);
    expect(fake.emails).toEqual(['a@x.in']);
    expect(fake.updates).toEqual([{ id: 'e1' }]);
    expect(r).toEqual({ sent: 1, skipped: 0 });
  });

  it('does not email when the event already has a proof', async () => {
    fake.events = [
      { id: 'e1', event_name: 'Hackathon', end_date: '2026-12-14', student: { email: 'a@x.in', name: 'Asha' } }
    ];
    fake.proofs = [{ request_id: 'e1' }];
    const r = await sendProofReminders(env);
    expect(fake.emails).toEqual([]);
    expect(fake.updates).toEqual([]);
    expect(r).toEqual({ sent: 0, skipped: 1 });
  });

  it('does not mark the request when the email fails, so it is retried', async () => {
    fake.events = [
      { id: 'e1', event_name: 'Hackathon', end_date: '2026-12-14', student: { email: 'a@x.in', name: 'Asha' } }
    ];
    fake.emailOk = false;
    const r = await sendProofReminders(env);
    expect(fake.updates).toEqual([]);
    expect(r).toEqual({ sent: 0, skipped: 1 });
  });

  it('skips a request whose student has no email', async () => {
    fake.events = [{ id: 'e1', event_name: 'Hackathon', end_date: '2026-12-14', student: null }];
    const r = await sendProofReminders(env);
    expect(fake.emails).toEqual([]);
    expect(r).toEqual({ sent: 0, skipped: 1 });
  });
});
