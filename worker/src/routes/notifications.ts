import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { getSupabase } from '../services/db';
import { requireAuth } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import type { Env } from '../config';

const notifications = new Hono<{ Bindings: Env }>();

// A signed-in user sees and marks only their own notifications.
notifications.use('*', requireAuth);

notifications.get('/', async (c) => {
  const user = c.get('authUser');
  const supabase = getSupabase(c.env);
  const { data, error } = await supabase
    .from('notifications')
    .select('id, type, title, body, link, read_at, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    return errorResponse(c, 500, 'DB_ERROR', 'Could not load notifications.');
  }
  const { count } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .is('read_at', null);
  return c.json({ data: data || [], unread: count || 0 });
});

notifications.post(
  '/read',
  zValidator('json', z.object({ ids: z.array(z.string().uuid()).max(100).optional(), all: z.boolean().optional() })),
  async (c) => {
    const user = c.get('authUser');
    const body = c.req.valid('json');
    const supabase = getSupabase(c.env);
    const now = new Date().toISOString();
    let query = supabase.from('notifications').update({ read_at: now }).eq('user_id', user.id).is('read_at', null);
    if (!body.all) {
      if (!body.ids || body.ids.length === 0) {
        return errorResponse(c, 400, 'INVALID_INPUT', 'Choose notifications to mark as read.');
      }
      query = query.in('id', body.ids);
    }
    const { error } = await query;
    if (error) {
      return errorResponse(c, 500, 'DB_ERROR', 'Could not update notifications.');
    }
    const { count } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .is('read_at', null);
    return c.json({ success: true, unread: count || 0 });
  }
);

export default notifications;
