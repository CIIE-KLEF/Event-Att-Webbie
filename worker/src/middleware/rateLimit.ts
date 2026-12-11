import type { MiddlewareHandler } from 'hono';
import type { Env } from '../config';

interface RateLimitOptions {
  max: number;
  windowSeconds: number;
}

export function rateLimit(options: RateLimitOptions): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    // Only the connecting IP counts. A client-sent X-User-Id header could be
    // changed on every request to dodge the limit.
    const identifier = c.req.header('CF-Connecting-IP') || 'unknown';
    const path = new URL(c.req.url).pathname;
    const bucket = `rl:${path}:${identifier}`;
    const now = Math.floor(Date.now() / 1000);
    const windowStart = now - (now % options.windowSeconds);
    const countKey = `${bucket}:${windowStart}`;

    let count = 0;
    try {
      const existing = await c.env.RATE_LIMITS.get(countKey);
      if (existing) count = parseInt(existing, 10);
    } catch {
      count = 0;
    }

    if (count >= options.max) {
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } }, 429);
    }

    await c.env.RATE_LIMITS.put(countKey, String(count + 1), { expirationTtl: options.windowSeconds });
    c.res.headers.set('X-RateLimit-Remaining', String(options.max - count - 1));

    await next();
  };
}
