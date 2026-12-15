import { describe, it, expect, vi, afterEach } from 'vitest';
import { RateLimiter } from '../worker/src/services/rateLimiter';

function makeLimiter() {
  const data = new Map<string, unknown>();
  const state = {
    storage: {
      get: async (k: string) => data.get(k),
      put: async (k: string, v: unknown) => void data.set(k, v)
    }
  };
  return new RateLimiter(state as never);
}

const check = (lim: RateLimiter, max = 3, windowSeconds = 60) =>
  lim
    .fetch(new Request('https://rate-limit/check', { method: 'POST', body: JSON.stringify({ max, windowSeconds }) }))
    .then((r) => r.json() as Promise<{ allowed: boolean; remaining: number }>);

describe('strict rate limiter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('allows up to the limit, then refuses, with no gap for a burst', async () => {
    const lim = makeLimiter();
    const results = [];
    for (let i = 0; i < 5; i++) results.push((await check(lim)).allowed);
    expect(results).toEqual([true, true, true, false, false]);
  });

  it('starts a new count after the window passes', async () => {
    const lim = makeLimiter();
    const now = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now);
    for (let i = 0; i < 3; i++) await check(lim);
    expect((await check(lim)).allowed).toBe(false);
    spy.mockReturnValue(now + 61_000);
    expect((await check(lim)).allowed).toBe(true);
  });
});
