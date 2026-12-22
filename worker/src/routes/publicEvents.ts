import { Hono } from 'hono';
import { getSupabase } from '../services/db';
import { downloadFromR2 } from '../services/r2';
import type { Env } from '../config';

const publicEvents = new Hono<{ Bindings: Env }>();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Public poster and uploaded QR image for a PUBLISHED event only. This lets
// the student Events page show images without sending a token in an <img> tag.
// Draft and archived events return 404 here; private files stay behind auth.
publicEvents.get('/:id/image/:kind', async (c) => {
  const id = c.req.param('id');
  const kind = c.req.param('kind');
  if (kind !== 'poster' && kind !== 'qr') {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Image not found.' } }, 404);
  }
  if (!c.env.R2_BUCKET || !UUID_RE.test(id)) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Image not found.' } }, 404);
  }
  const supabase = getSupabase(c.env);
  const { data: event } = await supabase
    .from('events')
    .select('poster_path, qr_code_path, status, deleted_at')
    .eq('id', id)
    .maybeSingle();
  if (!event || event.deleted_at || event.status !== 'published') {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Image not found.' } }, 404);
  }
  const key = kind === 'poster' ? event.poster_path : event.qr_code_path;
  if (!key) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Image not found.' } }, 404);
  }
  const file = await downloadFromR2(c.env.R2_BUCKET, key as string);
  if (!file) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Image not found.' } }, 404);
  }
  const headers = new Headers();
  headers.set('Content-Type', file.contentType || 'application/octet-stream');
  headers.set('Cache-Control', 'public, max-age=3600');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(file.data, { headers });
});

export default publicEvents;
