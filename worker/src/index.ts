import { Hono } from 'hono';
import { corsMiddleware } from './middleware/cors';
import { secureHeaders } from 'hono/secure-headers';

import auth from './routes/auth';
import requests from './routes/requests';
import approvals from './routes/approvals';
import documents from './routes/documents';
import admin from './routes/admin';
import profileRoutes from './routes/profile';
import onboarding from './routes/onboarding';
import facultyRoutes from './routes/faculty';
import importRoutes from './routes/import';
import eventsRoutes from './routes/events';
import permissionsRoutes from './routes/permissions';
import publicEvents from './routes/publicEvents';
import notificationsRoutes from './routes/notifications';
import mentorRoutes from './routes/mentor';
import mentorAdminRoutes from './routes/mentorAdmin';
import analyticsRoutes from './routes/analytics';
import { requireAuth, requireOnboarding } from './middleware/auth';
import { getSupabase } from './services/db';
import { sendProofReminders } from './services/proofReminder';
import type { Env } from './config';

export { RateLimiter } from './services/rateLimiter';

const app = new Hono<{ Bindings: Env }>();

// Only the portal origins may call the API from a browser.
app.use('*', (c, next) => corsMiddleware(
  (c.env.CORS_ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean)
)(c, next));
app.use(secureHeaders());

// Request timing: one JSON log line per request, correlated by X-Request-Id.
app.use('*', async (c, next) => {
  const start = Date.now();
  const rid = c.req.header('X-Request-Id') || crypto.randomUUID();
  c.header('X-Request-Id', rid);
  await next();
  const ms = Date.now() - start;
  c.header('Server-Timing', `app;dur=${ms}`);
  console.log(JSON.stringify({ evt: 'req', rid, m: c.req.method, p: new URL(c.req.url).pathname, s: c.res.status, ms }));
});

app.get('/api/health', async (c) => {
  const supabase = getSupabase(c.env);
  const { error } = await supabase.from('profiles').select('id').limit(1);
  let r2 = 'not_configured';
  if (c.env.R2_BUCKET) {
    try {
      await c.env.R2_BUCKET.list({ limit: 1 });
      r2 = 'ok';
    } catch {
      r2 = 'down';
    }
  }
  const db = error ? 'down' : 'ok';
  const healthy = db === 'ok' && (r2 === 'ok' || r2 === 'not_configured');
  return c.json(
    { status: healthy ? 'ok' : 'degraded', checks: { database: db, r2: r2 }, timestamp: new Date().toISOString() },
    healthy ? 200 : 503
  );
});

app.route('/api/auth', auth);
// Published event posters and QR images only; no private data is served here.
app.route('/api/public/events', publicEvents);
// Onboarding is allowed before the faculty gate opens.
app.route('/api/onboarding', onboarding);

const protectedRoutes = new Hono<{ Bindings: Env }>();
protectedRoutes.use(requireAuth);
protectedRoutes.use(requireOnboarding);
protectedRoutes.route('/requests', requests);
protectedRoutes.route('/approvals', approvals);
protectedRoutes.route('/documents', documents);
protectedRoutes.route('/admin', admin);
protectedRoutes.route('/import', importRoutes);
protectedRoutes.route('/faculty', facultyRoutes);
protectedRoutes.route('/profile', profileRoutes);
protectedRoutes.route('/events', eventsRoutes);
protectedRoutes.route('/permissions', permissionsRoutes);
protectedRoutes.route('/notifications', notificationsRoutes);
protectedRoutes.route('/mentor', mentorRoutes);
protectedRoutes.route('/admin/mentor', mentorAdminRoutes);
protectedRoutes.route('/analytics', analyticsRoutes);

app.route('/api', protectedRoutes);

app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: `Route ${c.req.method} ${c.req.path} does not exist.` } }, 404));

app.onError((err, c) => {
  console.error(`[api-error] ${c.req.method} ${c.req.path} :: ${err.stack || err.message}`);
  const status = err instanceof Error && /VERSION_MISMATCH/.test(err.message) ? 409 : 500;
  return c.json({ error: { code: status === 409 ? 'VERSION_MISMATCH' : 'INTERNAL_ERROR', message: 'An unexpected error occurred. Please try again.' } }, status);
});

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => {
    return app.fetch(request, env, ctx);
  },
  // Daily cron (see [triggers] in wrangler.toml).
  scheduled: (_event: ScheduledEvent, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(
      sendProofReminders(env)
        .then((r) => console.log(`[proof-reminder] ${JSON.stringify(r)}`))
        .catch((err: unknown) => console.error(`[proof-reminder] run failed: ${err instanceof Error ? err.message : String(err)}`))
    );
  }
};
