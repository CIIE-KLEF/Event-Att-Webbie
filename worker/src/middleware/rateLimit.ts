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
    const ns = c.env.RATE_LIMITER;
    const stub = ns.get(ns.idFromName(`${path}:${identifier}`));
    const res = await stub.fetch('https://rate-limit/check', {
      method: 'POST',
      body: JSON.stringify({ max: options.max, windowSeconds: options.windowSeconds })
    });
    const { allowed, remaining } = (await res.json()) as { allowed: boolean; remaining: number };
    if (!allowed) {
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } }, 429);
    }
    c.res.headers.set('X-RateLimit-Remaining', String(remaining));
    await next();
  };
}
