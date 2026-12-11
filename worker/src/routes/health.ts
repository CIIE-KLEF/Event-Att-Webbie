import { Hono } from 'hono';
import { getSupabase } from '../services/db';
import type { Env } from '../config';

const health = new Hono<{ Bindings: Env }>();

health.get('/', async (c) => {
  const checks: Record<string, string> = {};

  try {
    const supabase = getSupabase(c.env);
    const { error } = await supabase.from('profiles').select('id').limit(1);
    checks.database = error ? 'down' : 'ok';
  } catch {
    checks.database = 'down';
  }

  try {
    const list = await c.env.R2_BUCKET.list({ limit: 1 });
    checks.r2 = list.objects ? 'ok' : 'ok';
  } catch {
    checks.r2 = 'down';
  }

  const healthy = checks.database === 'ok' && checks.r2 === 'ok';
  return c.json(
    { status: healthy ? 'ok' : 'degraded', checks, timestamp: new Date().toISOString(), requestId: c.get('requestId') },
    healthy ? 200 : 503
  );
});

export default health;
