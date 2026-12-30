import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake grant table. Each test sets the grants a faculty member holds.
let grants: Array<{ faculty_user_id: string; permission_key: string; revoked_at: null }> = [];

vi.mock('../worker/src/services/db', () => ({
  getSupabase: () => ({
    from: () => {
      let rows = grants;
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, val: string) => {
          rows = rows.filter((r) => (r as unknown as Record<string, string>)[col] === val);
          return chain;
        },
        is: () => chain,
        then: (resolve: (v: { data: typeof rows }) => unknown) => resolve({ data: rows })
      };
      return chain;
    }
  })
}));

import { getAnalyticsScope } from '../worker/src/services/permissions';
import { SYSTEM_ADMIN_ID } from '@cii/shared';

const env = {} as never;
const faculty = (id: string) => ({ id, role: 'faculty' as const });
const grant = (id: string, key: string) => ({ faculty_user_id: id, permission_key: key, revoked_at: null });

describe('analytics scope (server-side)', () => {
  beforeEach(() => {
    grants = [];
  });

  it('gives the primary administrator every batch', async () => {
    const scope = await getAnalyticsScope(env, { id: SYSTEM_ADMIN_ID, role: 'admin' });
    expect(scope).toEqual({ allowed: true, primary: true, batches: ['Y23', 'Y24', 'Y25'] });
  });

  it('refuses a second administrator (analytics stay primary-only)', async () => {
    const scope = await getAnalyticsScope(env, { id: 'other-admin', role: 'admin' });
    expect(scope.allowed).toBe(false);
  });

  it('refuses students', async () => {
    const scope = await getAnalyticsScope(env, { id: 's1', role: 'student' });
    expect(scope.allowed).toBe(false);
  });

  it('gives faculty only the batches they were granted', async () => {
    grants = [
      grant('f1', 'faculty.dashboard.view'),
      grant('f1', 'analytics.view'),
      grant('f1', 'analytics.batch.Y24')
    ];
    const scope = await getAnalyticsScope(env, faculty('f1'));
    expect(scope).toEqual({ allowed: true, primary: false, batches: ['Y24'] });
  });

  it('denies faculty without the dashboard key, even with analytics and batches', async () => {
    grants = [grant('f2', 'analytics.view'), grant('f2', 'analytics.batch.Y23')];
    expect((await getAnalyticsScope(env, faculty('f2'))).allowed).toBe(false);
  });

  it('denies faculty without the analytics key', async () => {
    grants = [grant('f3', 'faculty.dashboard.view'), grant('f3', 'analytics.batch.Y23')];
    expect((await getAnalyticsScope(env, faculty('f3'))).allowed).toBe(false);
  });

  it('denies faculty who hold analytics keys but no batch key', async () => {
    grants = [grant('f4', 'faculty.dashboard.view'), grant('f4', 'analytics.view')];
    expect((await getAnalyticsScope(env, faculty('f4'))).allowed).toBe(false);
  });

  it('does not let one faculty member see another member\'s grants', async () => {
    grants = [grant('f5', 'faculty.dashboard.view'), grant('f5', 'analytics.view'), grant('f5', 'analytics.batch.Y25')];
    const scope = await getAnalyticsScope(env, faculty('someone-else'));
    expect(scope.allowed).toBe(false);
    expect(scope.batches).toEqual([]);
  });
});
