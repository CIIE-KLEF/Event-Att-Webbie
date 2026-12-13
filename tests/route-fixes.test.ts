import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';

// Fake database: each table holds the rows returned for select and update.
const db = vi.hoisted(() => ({ tables: {} as Record<string, { select?: unknown; update?: unknown }> }));

vi.mock('../worker/src/services/db', () => {
  const chain = (result: unknown) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'in', 'order', 'limit', 'single', 'maybeSingle']) b[m] = () => b;
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result).then(ok, bad);
    return b;
  };
  return {
    getSupabase: () => ({
      from: (table: string) => ({
        select: () => chain(db.tables[table]?.select ?? { data: null, error: null }),
        update: () => chain(db.tables[table]?.update ?? { data: null, error: null })
      })
    })
  };
});
vi.mock('../worker/src/services/audit', () => ({ logAudit: async () => {} }));
vi.mock('../worker/src/middleware/rateLimit', () => ({ rateLimit: () => async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../worker/src/services/approvals', () => ({ getResolvedSteps: async () => [] }));
vi.mock('../worker/src/services/r2', () => ({
  downloadFromR2: async () => null,
  uploadToR2: async () => ({ size: 0 }),
  isValidPdfMagicBytes: () => true,
  isValidImageMagicBytes: () => true
}));
vi.mock('../worker/src/services/scanner', () => ({ scanFile: async () => ({ clean: true }) }));
// The test sends the user as headers; the real middleware is replaced.
vi.mock('../worker/src/middleware/auth', () => ({
  requireAuth: async (c: any, next: () => Promise<void>) => {
    c.set('authUser', { id: c.req.header('x-user-id') });
    c.set('profile', { role: c.req.header('x-role'), is_counsellor: c.req.header('x-counsellor') === '1' });
    await next();
  },
  requireRole: (...roles: string[]) => async (c: any, next: () => Promise<void>) => {
    if (!roles.includes(c.get('profile').role)) return c.json({ error: { code: 'FORBIDDEN' } }, 403);
    await next();
  }
}));

import documents from '../worker/src/routes/documents';
import requests from '../worker/src/routes/requests';

const env = { R2_BUCKET: {} } as any;
const app = new Hono();
app.route('/api/documents', documents);
app.route('/api/requests', requests);

const doc = { data: { owner_id: 'student-1', request_type: 'event', request_id: 'r1', category: 'event_proof', r2_key: 'k', mime: 'application/pdf', original_filename: 'a.pdf' }, error: null };

beforeEach(() => {
  db.tables = {};
});

describe('document download for counsellors', () => {
  it('lets the student counsellor open the proof', async () => {
    db.tables.documents = { select: doc };
    db.tables.profiles = { select: { data: { counsellor_id: 'faculty-1' }, error: null } };
    const res = await app.request('/api/documents/download/d1', { headers: { 'x-user-id': 'faculty-1', 'x-role': 'faculty' } }, env);
    expect(res.status).not.toBe(403); // passed the check; file is missing in this test, so 404
    expect(res.status).toBe(404);
  });

  it('blocks a faculty member who is not the counsellor', async () => {
    db.tables.documents = { select: doc };
    db.tables.profiles = { select: { data: { counsellor_id: 'faculty-1' }, error: null } };
    const res = await app.request('/api/documents/download/d1', { headers: { 'x-user-id': 'faculty-2', 'x-role': 'faculty' } }, env);
    expect(res.status).toBe(403);
  });
});

describe('withdraw request', () => {
  const pending = { data: { student_id: 'student-1', status: 'Pending' }, error: null };
  const del = (headers: Record<string, string> = {}) =>
    app.request('/api/requests/event/e1', { method: 'DELETE', headers: { 'x-user-id': 'student-1', 'x-role': 'student', ...headers } }, env);

  it('returns 500 when the update fails', async () => {
    db.tables.event_requests = { select: pending, update: { data: null, error: { message: 'boom' } } };
    expect((await del()).status).toBe(500);
  });

  it('returns 409 when the request was decided after the status check', async () => {
    db.tables.event_requests = { select: pending, update: { data: [], error: null } };
    expect((await del()).status).toBe(409);
  });

  it('succeeds when the request is still pending', async () => {
    db.tables.event_requests = { select: pending, update: { data: [{ id: 'e1' }], error: null } };
    expect((await del()).status).toBe(200);
  });
});
