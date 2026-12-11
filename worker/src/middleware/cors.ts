import type { Context, Next } from 'hono';

export function corsMiddleware(allowedOrigins: string | string[] = []) {
  return async (c: Context, next: Next) => {
    const origin = c.req.header('Origin');
    if (typeof allowedOrigins === 'string') {
      if (origin && origin === allowedOrigins) {
        c.res.headers.set('Access-Control-Allow-Origin', origin);
      }
    } else if (Array.isArray(allowedOrigins)) {
      if (allowedOrigins.includes(origin || '')) {
        c.res.headers.set('Access-Control-Allow-Origin', origin || '');
      }
    }
    // Always set these headers
    c.res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    c.res.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key, X-MFA-Token');
    c.res.headers.set('Vary', 'Origin');
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }
    await next();
  };
}
