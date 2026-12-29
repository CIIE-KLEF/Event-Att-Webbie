import { Hono, type Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  EventInputSchema,
  EventStatusChangeSchema,
  EventImportSchema,
  eventCapabilities,
  type EventInput,
  type EventStatus,
  type PermissionKey
} from '@cii/shared';
import { getSupabase } from '../services/db';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { errorResponse } from '../utils/response';
import { hasPermission, getEffectivePermissions } from '../services/permissions';
import {
  uploadToR2,
  downloadFromR2,
  deleteFromR2,
  isValidPdfMagicBytes,
  isValidImageMagicBytes
} from '../services/r2';
import type { Env } from '../config';

const events = new Hono<{ Bindings: Env }>();

const MAX_EVENT_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EVENT_DOC_MIMES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const MIME_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp'
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function can(
  c: Context<{ Bindings: Env }>,
  key: PermissionKey
): Promise<boolean> {
  const profile = c.get('profile');
  return hasPermission(c.env, profile, key);
}

// Own keys act on the actor's events; all keys act on every event.
async function getCaps(c: Context<{ Bindings: Env }>) {
  const profile = c.get('profile');
  const actor = c.get('authUser');
  const granted = await getEffectivePermissions(c.env, profile);
  return eventCapabilities(profile.role, granted, actor?.id);
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'event'
  );
}

async function uniqueSlug(env: Env, title: string): Promise<string> {
  const supabase = getSupabase(env);
  const base = slugify(title);
  const { data } = await supabase.from('events').select('slug').like('slug', `${base}%`);
  const used = new Set((data ?? []).map((r) => r.slug as string));
  if (!used.has(base)) return base;
  for (let i = 2; i < 500; i++) {
    const next = `${base}-${i}`;
    if (!used.has(next)) return next;
  }
  return `${base}-${crypto.randomUUID().slice(0, 6)}`;
}

function inputToRow(input: Partial<EventInput>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (input.title !== undefined) row.title = input.title;
  if (input.organisation !== undefined) row.organisation = input.organisation;
  if (input.category !== undefined) row.category = input.category;
  if (input.shortDescription !== undefined) row.short_description = input.shortDescription ?? null;
  if (input.description !== undefined) row.description = input.description;
  if (input.eligibility !== undefined) row.eligibility = input.eligibility ?? null;
  if (input.location !== undefined) row.location = input.location ?? null;
  if (input.eventMode !== undefined) row.event_mode = input.eventMode ?? null;
  if (input.applicationDeadline !== undefined) row.application_deadline = input.applicationDeadline ?? null;
  if (input.timezone !== undefined) row.timezone = input.timezone ?? null;
  if (input.registrationUrl !== undefined) row.registration_url = input.registrationUrl ?? null;
  if (input.officialWebsite !== undefined) row.official_website = input.officialWebsite ?? null;
  if (input.benefits !== undefined) row.benefits = input.benefits ?? null;
  if (input.importantDates !== undefined) row.important_dates = input.importantDates ?? null;
  if (input.requiredDocuments !== undefined) row.required_documents = input.requiredDocuments ?? null;
  if (input.contactInfo !== undefined) row.contact_info = input.contactInfo ?? null;
  return row;
}

async function auditEvent(
  c: Context<{ Bindings: Env }>,
  eventId: string,
  action: string,
  previous: Record<string, unknown> | null,
  next: Record<string, unknown> | null
) {
  const actor = c.get('authUser');
  const supabase = getSupabase(c.env);
  await supabase.from('event_audit_logs').insert({
    event_id: eventId,
    actor_id: actor?.id || null,
    action,
    previous_values: previous,
    new_values: next
  });
  await logAudit(
    c,
    actor?.id || '',
    `EVENT_${action.toUpperCase()}`,
    'events',
    eventId,
    previous,
    next,
    c.req.header('CF-Connecting-IP') || ''
  );
}

const ListQuerySchema = z.object({
  scope: z.enum(['public', 'manage']).default('public'),
  search: z.string().max(120).optional(),
  category: z.string().max(100).optional(),
  mode: z.enum(['online', 'offline', 'hybrid']).optional(),
  status: z.enum(['draft', 'published', 'archived', 'all']).optional(),
  filter: z.enum(['all', 'upcoming', 'open', 'closing_soon', 'closed']).default('all')
});

// ---------------------------------------------------------------------------
// List events. Students and faculty without a permission see published only.
// ---------------------------------------------------------------------------
events.get('/', zValidator('query', ListQuerySchema), async (c) => {
  const profile = c.get('profile');
  const query = c.req.valid('query');
  const supabase = getSupabase(c.env);
  const manage = query.scope === 'manage';
  const actor = c.get('authUser');
  const capabilities = await getCaps(c);

  if (manage && !capabilities.canViewList) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view the event management list.');
  }

  let dbQuery = supabase.from('events').select('*').is('deleted_at', null);

  if (manage) {
    // A user with only view-own sees the events they created.
    if (!capabilities.viewAll) dbQuery = dbQuery.eq('created_by', actor.id);
    if (query.status && query.status !== 'all') dbQuery = dbQuery.eq('status', query.status);
  } else {
    dbQuery = dbQuery.eq('status', 'published');
  }

  if (query.search) {
    const term = query.search.replace(/[%,()]/g, '').trim();
    if (term) dbQuery = dbQuery.or(`title.ilike.%${term}%,organisation.ilike.%${term}%`);
  }
  if (query.category) dbQuery = dbQuery.eq('category', query.category);
  if (query.mode) dbQuery = dbQuery.eq('event_mode', query.mode);

  const now = new Date().toISOString();
  const weekAhead = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  if (query.filter === 'open' || query.filter === 'upcoming') {
    dbQuery = dbQuery.or(`application_deadline.is.null,application_deadline.gte.${now}`);
  } else if (query.filter === 'closing_soon') {
    dbQuery = dbQuery.gte('application_deadline', now).lte('application_deadline', weekAhead);
  } else if (query.filter === 'closed') {
    dbQuery = dbQuery.lt('application_deadline', now);
  }

  const { data, error } = await dbQuery.order('created_at', { ascending: false }).limit(300);
  if (error) {
    console.error('[events] list failed', error.message, profile.role);
    return errorResponse(c, 500, 'DB_ERROR', 'Could not load events.');
  }
  return c.json({ data: data ?? [] });
});

// ---------------------------------------------------------------------------
// Import rows (CSV preview is built in the browser, rows are checked here).
// Every valid row is saved as a draft. Nothing is published automatically.
// ---------------------------------------------------------------------------
events.post('/import', rateLimit({ max: 10, windowSeconds: 60 }), zValidator('json', EventImportSchema), async (c) => {
  if (!(await can(c, 'events.create'))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to create events.');
  }
  const actor = c.get('authUser');
  const body = c.req.valid('json');
  const supabase = getSupabase(c.env);

  const { data: existing } = await supabase.from('events').select('title, organisation');
  const seen = new Set((existing ?? []).map((e) => `${String(e.title).trim().toLowerCase()}|${String(e.organisation).trim().toLowerCase()}`));

  const results: Array<{
    row: number;
    title: string | null;
    status: 'created' | 'skipped' | 'invalid';
    errors?: string[];
    reason?: string;
    id?: string;
  }> = [];
  let created = 0;
  let skipped = 0;
  let invalid = 0;

  for (let i = 0; i < body.rows.length; i++) {
    const parsed = EventInputSchema.safeParse(body.rows[i]);
    if (!parsed.success) {
      invalid++;
      const rawTitle = (body.rows[i] as { title?: unknown } | null)?.title;
      results.push({
        row: i + 1,
        title: typeof rawTitle === 'string' ? rawTitle : null,
        status: 'invalid',
        errors: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'row'}: ${issue.message}`)
      });
      continue;
    }
    const row = parsed.data;
    const key = `${row.title.trim().toLowerCase()}|${row.organisation.trim().toLowerCase()}`;
    if (seen.has(key)) {
      skipped++;
      results.push({ row: i + 1, title: row.title, status: 'skipped', reason: 'Duplicate event (same title and organisation)' });
      continue;
    }
    const insert = {
      ...inputToRow(row),
      slug: await uniqueSlug(c.env, row.title),
      status: 'draft' as EventStatus,
      created_by: actor.id,
      updated_by: actor.id
    };
    const { data: saved, error } = await supabase.from('events').insert(insert).select('id').single();
    if (error || !saved) {
      invalid++;
      results.push({ row: i + 1, title: row.title, status: 'invalid', errors: [error?.message || 'Could not save this row'] });
      continue;
    }
    seen.add(key);
    created++;
    await auditEvent(c, saved.id, 'created_from_import', null, insert);
    results.push({ row: i + 1, title: row.title, status: 'created', id: saved.id });
  }

  // Keep the failure reasons in the log for the admin and for the faculty member
  // who imported the file.
  const issues = results
    .filter((r) => r.status !== 'created')
    .map((r) => ({
      row: r.row,
      title: r.title,
      type: r.status === 'skipped' ? 'duplicate' : 'invalid',
      message: r.reason || (r.errors && r.errors.length > 0 ? r.errors.join('; ') : 'Row was not imported.')
    }));
  await logAudit(
    c,
    actor.id,
    'EVENT_IMPORT',
    'events',
    '',
    null,
    {
      status: issues.length > 0 ? 'needs_attention' : 'completed',
      source: 'event_import',
      created,
      skipped,
      invalid,
      issues: issues.slice(0, 100)
    },
    '',
    {
      targetLabel: 'Event CSV import',
      permissionResult: 'Allowed: events.create',
      dbResult: `${created} rows saved as drafts`,
      timeline: [
        { step: 'Received CSV rows', detail: `${body.rows.length} rows`, ok: true, at: new Date().toISOString() },
        { step: 'Validated and checked duplicates', detail: `${skipped} duplicate, ${invalid} invalid`, ok: issues.length === 0, at: new Date().toISOString() },
        { step: 'Saved drafts', detail: `${created} created`, ok: true, at: new Date().toISOString() }
      ]
    }
  );
  return c.json({ success: true, created, skipped, invalid, results });
});

// ---------------------------------------------------------------------------
// One event by id or slug
// ---------------------------------------------------------------------------
events.get('/:idOrSlug', async (c) => {
  const profile = c.get('profile');
  const idOrSlug = c.req.param('idOrSlug');
  const supabase = getSupabase(c.env);
  const column = UUID_RE.test(idOrSlug) ? 'id' : 'slug';

  const { data: event, error } = await supabase
    .from('events')
    .select('*')
    .eq(column, idOrSlug)
    .is('deleted_at', null)
    .maybeSingle();
  if (error || !event) {
    return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');
  }

  if (event.status !== 'published') {
    const capabilities = await getCaps(c);
    if (!capabilities.canViewEvent(event.created_by)) {
      return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');
    }
  }

  const { data: docs } = await supabase
    .from('event_documents')
    .select('*')
    .eq('event_id', event.id)
    .order('created_at', { ascending: true });

  return c.json({ event, documents: docs ?? [] });
});

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------
events.post('/', rateLimit({ max: 30, windowSeconds: 60 }), zValidator('json', EventInputSchema), async (c) => {
  if (!(await can(c, 'events.create'))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to create events.');
  }
  const actor = c.get('authUser');
  const input = c.req.valid('json');
  const supabase = getSupabase(c.env);

  const insert = {
    ...inputToRow(input),
    slug: await uniqueSlug(c.env, input.title),
    status: 'draft',
    created_by: actor.id,
    updated_by: actor.id
  };
  const { data, error } = await supabase.from('events').insert(insert).select('*').single();
  if (error || !data) {
    return errorResponse(c, 500, 'DB_ERROR', 'Could not save the event.');
  }
  await auditEvent(c, data.id, 'created', null, insert as Record<string, unknown>);
  return c.json({ success: true, event: data }, 201);
});

// ---------------------------------------------------------------------------
// Edit. Faculty can edit only the events they created; admins can edit all.
// Status changes go through /:id/status so publish permission is enforced.
// ---------------------------------------------------------------------------
events.patch('/:id', zValidator('json', EventInputSchema.partial()), async (c) => {
  const actor = c.get('authUser');
  const capabilities = await getCaps(c);
  const id = c.req.param('id');
  const input = c.req.valid('json');
  const supabase = getSupabase(c.env);

  const { data: existing } = await supabase.from('events').select('*').eq('id', id).is('deleted_at', null).maybeSingle();
  if (!existing) return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');
  if (!capabilities.canEdit(existing.created_by)) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to edit this event. You can edit only events you created.');
  }

  const updates = { ...inputToRow(input), updated_by: actor.id, updated_at: new Date().toISOString() };
  const { data, error } = await supabase.from('events').update(updates).eq('id', id).select('*').single();
  if (error || !data) return errorResponse(c, 500, 'DB_ERROR', 'Could not save the event.');

  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (key !== 'updated_by' && key !== 'updated_at' && existing[key] !== value) changed[key] = value;
  }
  await auditEvent(c, id, 'updated', { changed_fields: Object.keys(changed) }, changed);
  return c.json({ success: true, event: data });
});

// ---------------------------------------------------------------------------
// Delete (soft delete, kept for the audit trail)
// ---------------------------------------------------------------------------
events.delete('/:id', async (c) => {
  const actor = c.get('authUser');
  const capabilities = await getCaps(c);
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  const { data: existing } = await supabase.from('events').select('*').eq('id', id).is('deleted_at', null).maybeSingle();
  if (!existing) return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');
  if (!capabilities.canDelete(existing.created_by)) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to delete this event. You can delete only events you created.');
  }

  const { error } = await supabase
    .from('events')
    .update({ deleted_at: new Date().toISOString(), status: 'archived', updated_by: actor.id, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not delete the event.');
  await auditEvent(c, id, 'deleted', { title: existing.title, status: existing.status }, null);
  return c.json({ success: true });
});

// ---------------------------------------------------------------------------
// Publish / unpublish / archive
// ---------------------------------------------------------------------------
events.post('/:id/status', zValidator('json', EventStatusChangeSchema), async (c) => {
  const { status } = c.req.valid('json');
  const needed: PermissionKey = status === 'archived' ? 'events.archive' : 'events.publish';
  if (!(await can(c, needed))) {
    return errorResponse(c, 403, 'FORBIDDEN', `You do not have permission to ${status === 'archived' ? 'archive' : 'publish or unpublish'} events.`);
  }
  const actor = c.get('authUser');
  const id = c.req.param('id');
  const supabase = getSupabase(c.env);

  const { data: existing } = await supabase.from('events').select('*').eq('id', id).is('deleted_at', null).maybeSingle();
  if (!existing) return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');

  const updates: Record<string, unknown> = {
    status,
    updated_by: actor.id,
    updated_at: new Date().toISOString()
  };
  if (status === 'published') {
    if (!existing.published_at) updates.published_at = new Date().toISOString();
  } else if (status === 'draft') {
    updates.published_at = null;
  }

  const { data, error } = await supabase.from('events').update(updates).eq('id', id).select('*').single();
  if (error || !data) return errorResponse(c, 500, 'DB_ERROR', 'Could not change the event status.');

  const action = status === 'published' ? 'published' : status === 'draft' ? 'unpublished' : 'archived';
  await auditEvent(c, id, action, { status: existing.status }, { status });
  return c.json({ success: true, event: data });
});

// ---------------------------------------------------------------------------
// Documents: poster, attachments and uploaded QR images (private R2 storage)
// ---------------------------------------------------------------------------
events.post('/:id/documents', rateLimit({ max: 30, windowSeconds: 60 }), async (c) => {
  const eventId = c.req.param('id');
  const supabase = getSupabase(c.env);
  const actor = c.get('authUser');

  if (!c.env.R2_BUCKET) {
    return errorResponse(c, 503, 'STORAGE_NOT_CONFIGURED', 'Document storage is not configured.');
  }
  if (!(await can(c, 'events.manage_documents'))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to manage event documents.');
  }

  const form = await c.req.parseBody();
  const file = form['file'];
  const kind = String(form['kind'] || 'attachment');
  if (!['poster', 'attachment', 'qr'].includes(kind)) {
    return errorResponse(c, 400, 'INVALID_KIND', 'kind must be poster, attachment or qr.');
  }
  if (kind === 'qr' && !(await can(c, 'events.manage_qr'))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to manage event QR codes.');
  }
  if (!file || !(file instanceof File)) {
    return errorResponse(c, 400, 'NO_FILE', 'A file is required.');
  }
  if (!ALLOWED_EVENT_DOC_MIMES.includes(file.type)) {
    return errorResponse(c, 400, 'INVALID_MIME', 'Only PDF, PNG, JPG, JPEG and WebP files are allowed.');
  }
  if (kind === 'qr' && file.type === 'application/pdf') {
    return errorResponse(c, 400, 'INVALID_MIME', 'A QR upload must be an image (PNG, JPG or WebP).');
  }

  const { data: event } = await supabase.from('events').select('id, title, poster_path, qr_code_path').eq('id', eventId).is('deleted_at', null).maybeSingle();
  if (!event) return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');

  const data = await file.arrayBuffer();
  if (data.byteLength > MAX_EVENT_FILE_BYTES) {
    return errorResponse(c, 400, 'FILE_TOO_LARGE', 'File exceeds the 5 MB limit for event files.');
  }
  const signatureOk =
    file.type === 'application/pdf' ? isValidPdfMagicBytes(data) : isValidImageMagicBytes(data, file.type);
  if (!signatureOk) {
    return errorResponse(c, 400, 'INVALID_FILE_SIGNATURE', 'File content does not match its type.');
  }

  const ext = MIME_EXT[file.type];
  const r2Key = `events/${eventId}/${crypto.randomUUID()}.${ext}`;
  const upload = await uploadToR2(c.env.R2_BUCKET, r2Key, data, file.type);

  const { data: doc, error: dbErr } = await supabase
    .from('event_documents')
    .insert({
      event_id: eventId,
      file_name: file.name.slice(0, 180),
      file_path: r2Key,
      file_type: file.type,
      file_size: upload.size,
      kind,
      uploaded_by: actor.id
    })
    .select('*')
    .single();
  if (dbErr || !doc) {
    await deleteFromR2(c.env.R2_BUCKET, r2Key).catch(() => undefined);
    return errorResponse(c, 500, 'DB_ERROR', 'Could not save the document record.');
  }

  const pointer: Record<string, unknown> = { updated_by: actor.id, updated_at: new Date().toISOString() };
  if (kind === 'poster') pointer.poster_path = r2Key;
  if (kind === 'qr') pointer.qr_code_path = r2Key;
  if (Object.keys(pointer).length > 2) {
    await supabase.from('events').update(pointer).eq('id', eventId);
  }

  await auditEvent(c, eventId, 'document_uploaded', null, { kind, file_name: doc.file_name, file_type: doc.file_type, file_size: doc.file_size });
  return c.json({ success: true, document: doc }, 201);
});

events.get('/:id/documents/:docId', async (c) => {
  const eventId = c.req.param('id');
  const docId = c.req.param('docId');
  const supabase = getSupabase(c.env);
  if (!c.env.R2_BUCKET) return errorResponse(c, 503, 'STORAGE_NOT_CONFIGURED', 'Document storage is not configured.');

  const { data: event } = await supabase.from('events').select('id, status, created_by').eq('id', eventId).is('deleted_at', null).maybeSingle();
  if (!event) return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');
  if (event.status !== 'published') {
    const capabilities = await getCaps(c);
    if (!capabilities.canViewEvent(event.created_by)) {
      return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');
    }
  }

  const { data: doc } = await supabase.from('event_documents').select('*').eq('id', docId).eq('event_id', eventId).maybeSingle();
  if (!doc) return errorResponse(c, 404, 'DOCUMENT_NOT_FOUND', 'Document not found.');

  const file = await downloadFromR2(c.env.R2_BUCKET, doc.file_path as string);
  if (!file) return errorResponse(c, 404, 'FILE_NOT_FOUND', 'File data is missing from storage.');

  const headers = new Headers();
  headers.set('Content-Type', doc.file_type || 'application/octet-stream');
  headers.set('Content-Disposition', `inline; filename="${String(doc.file_name || 'event-file').replace(/["\r\n]/g, '')}"`);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', event.status === 'published' ? 'private, max-age=3600' : 'private, no-store');
  return new Response(file.data, { headers });
});

events.delete('/:id/documents/:docId', async (c) => {
  const eventId = c.req.param('id');
  const docId = c.req.param('docId');
  const supabase = getSupabase(c.env);
  const actor = c.get('authUser');

  const { data: doc } = await supabase.from('event_documents').select('*').eq('id', docId).eq('event_id', eventId).maybeSingle();
  if (!doc) return errorResponse(c, 404, 'DOCUMENT_NOT_FOUND', 'Document not found.');

  const needed: PermissionKey = doc.kind === 'qr' ? 'events.manage_qr' : 'events.manage_documents';
  if (!(await can(c, needed))) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to remove this file.');
  }

  await supabase.from('event_documents').delete().eq('id', docId);
  if (c.env.R2_BUCKET && doc.file_path) {
    await deleteFromR2(c.env.R2_BUCKET, doc.file_path as string).catch(() => undefined);
  }
  const pointer: Record<string, unknown> = { updated_by: actor.id, updated_at: new Date().toISOString() };
  if (doc.kind === 'poster') pointer.poster_path = null;
  if (doc.kind === 'qr') pointer.qr_code_path = null;
  await supabase.from('events').update(pointer).eq('id', eventId);

  await auditEvent(c, eventId, 'document_removed', { kind: doc.kind, file_name: doc.file_name }, null);
  return c.json({ success: true });
});

// ---------------------------------------------------------------------------
// Audit trail for one event
// ---------------------------------------------------------------------------
events.get('/:id/audit', async (c) => {
  const supabase = getSupabase(c.env);
  const id = c.req.param('id');
  const { data: eventRow } = await supabase.from('events').select('id, created_by').eq('id', id).maybeSingle();
  if (!eventRow) return errorResponse(c, 404, 'NOT_FOUND', 'Event not found.');
  const capabilities = await getCaps(c);
  if (!capabilities.canViewEvent(eventRow.created_by)) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to view event history.');
  }
  const { data, error } = await supabase
    .from('event_audit_logs')
    .select('*')
    .eq('event_id', id)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return errorResponse(c, 500, 'DB_ERROR', 'Could not load event history.');

  const actorIds = [...new Set((data ?? []).map((r) => r.actor_id as string | null).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data: actors } = await supabase.from('profiles').select('id, name').in('id', actorIds);
    for (const a of actors ?? []) names.set(a.id as string, a.name as string);
  }
  return c.json({
    data: (data ?? []).map((r) => ({ ...r, actor_name: r.actor_id ? names.get(r.actor_id as string) || null : null }))
  });
});

export default events;
