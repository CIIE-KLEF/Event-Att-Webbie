import type { Context, Next } from 'hono';

export async function requestId(c: Context, next: Next) {
  const incoming = c.req.header('X-Request-Id');
  const id = incoming || crypto.randomUUID();
  c.set('requestId', id);
  c.res.headers.set('X-Request-Id', id);
  await next();
}
