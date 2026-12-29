import { Hono } from 'hono';
import { getSupabase } from '../services/db';
import {
  uploadToR2,
  downloadFromR2,
  isValidPdfMagicBytes,
  isValidImageMagicBytes
} from '../services/r2';
import { scanFile } from '../services/scanner';
import { logAudit } from '../services/audit';
import { rateLimit } from '../middleware/rateLimit';
import { requireAuth, requireRole } from '../middleware/auth';
import { errorResponse } from '../utils/response';
import { MAX_UPLOAD_FILE_SIZE, ALLOWED_EVENT_PROOF_MIMES, type Env } from '../config';
import { getResolvedSteps } from '../services/approvals';
import { isActiveMentee, notifyMentor } from '../services/participation';

const documents = new Hono<{ Bindings: Env }>();

// 1. Upload Event Proof (student uploading own request proof)
documents.post(
  '/upload',
  requireAuth,
  requireRole('student'),
  rateLimit({ max: 20, windowSeconds: 60 }),
  async (c) => {
    const user = c.get('authUser');
    const supabase = getSupabase(c.env);

    if (!c.env.R2_BUCKET) {
      return errorResponse(c, 503, 'STORAGE_NOT_CONFIGURED', 'Document storage is not configured yet. Please contact an administrator.');
    }

    const form = await c.req.parseBody();
    const file = form['file'];
    const category = form['category'] as string | undefined;
    const requestIdStr = form['requestId'] as string | undefined;

    if (!file || !(file instanceof File)) {
      return errorResponse(c, 400, 'NO_FILE', 'A file is required.');
    }
    if (category !== 'event_proof') {
      return errorResponse(c, 400, 'INVALID_CATEGORY', 'Category must be "event_proof".');
    }
    if (!requestIdStr) {
      return errorResponse(c, 400, 'NO_REQUEST_ID', 'requestId is required.');
    }

    const { data: reqData, error: reqErr } = await supabase
      .from('event_requests')
      .select('id, status, student_id, event_name')
      .eq('id', requestIdStr)
      .eq('student_id', user.id)
      .single();

    if (reqErr || !reqData) {
      return errorResponse(c, 404, 'REQUEST_NOT_FOUND', 'Linked request not found.');
    }

    const status = reqData.status;
    if (status !== 'Approved' && status !== 'Proof Pending') {
      return errorResponse(c, 400, 'INVALID_STATUS', 'Event proof can only be attached to an Approved or Proof Pending event request.');
    }

    const data = await file.arrayBuffer();
    if (data.byteLength > MAX_UPLOAD_FILE_SIZE) {
      return errorResponse(c, 400, 'FILE_TOO_LARGE', 'File exceeds the 3 MB limit.');
    }

    if (!ALLOWED_EVENT_PROOF_MIMES.includes(file.type)) {
      return errorResponse(c, 400, 'INVALID_MIME', 'Event proof must be a PDF, JPG, or PNG file (max 3 MB).');
    }
    const signatureOk =
      file.type === 'application/pdf' ? isValidPdfMagicBytes(data) : isValidImageMagicBytes(data, file.type);
    if (!signatureOk) {
      return errorResponse(c, 400, 'INVALID_FILE_SIGNATURE', 'File content does not match the provided MIME type (magic bytes check failed).');
    }

    const scan = await scanFile(c.env, data);
    if (!scan.clean) {
      return errorResponse(c, 400, 'MALWARE_DETECTED', 'The uploaded file failed security scanning.');
    }

    const r2Key = `event/${user.id}/${crypto.randomUUID()}.bin`;
    const uploadResult = await uploadToR2(c.env.R2_BUCKET, r2Key, data, file.type);

    const { data: docRecord, error: dbErr } = await supabase
      .from('documents')
      .insert({
        owner_id: user.id,
        request_type: 'event',
        request_id: requestIdStr,
        category: 'event_proof',
        r2_key: r2Key,
        sha256: uploadResult.sha256,
        size_bytes: uploadResult.size,
        mime: file.type,
        original_filename: file.name.slice(0, 150),
        uploaded_at: new Date().toISOString()
      })
      .select()
      .single();

    if (dbErr || !docRecord) {
      return errorResponse(c, 500, 'DB_ERROR', 'Failed to register document in database.');
    }

    const { data: eReq } = await supabase.from('event_requests').select('version').eq('id', requestIdStr).single();
    if (eReq) {
      await supabase
        .from('event_requests')
        .update({ status: 'Proof Pending', version: eReq.version + 1, updated_at: new Date().toISOString() })
        .eq('id', requestIdStr);
    }

    await logAudit(
      c,
      user.id,
      'UPLOAD_DOCUMENT',
      'documents',
      docRecord.id,
      null,
      { category: 'event_proof', r2_key: r2Key, size_bytes: uploadResult.size, mime: file.type },
      c.req.header('CF-Connecting-IP') || ''
    );

    // Tell the student's active mentor about the post-event proof.
    const { data: studentProfile } = await supabase.from('profiles').select('name').eq('id', user.id).maybeSingle();
    c.executionCtx.waitUntil(
      notifyMentor(c.env, user.id, 'proof_submitted', {
        requestId: requestIdStr,
        documentId: docRecord.id as string,
        studentName: (studentProfile?.name as string) || 'A student',
        eventName: reqData.event_name || 'an event',
        eventId: requestIdStr
      }).catch((err) => console.error('[mentor-notify] proof failed', err))
    );

    return c.json({ success: true, document: docRecord }, 201);
  }
);

// 2. Download Document (private streaming via Worker)
documents.get('/download/:id', requireAuth, async (c) => {
  const user = c.get('authUser');
  const profile = c.get('profile');
  const docId = c.req.param('id');
  const supabase = getSupabase(c.env);

  if (!c.env.R2_BUCKET) {
    return errorResponse(c, 503, 'STORAGE_NOT_CONFIGURED', 'Document storage is not configured yet.');
  }

  const { data: docRecord, error: docErr } = await supabase
    .from('documents')
    .select('owner_id, request_type, request_id, category, r2_key, mime, original_filename')
    .eq('id', docId)
    .is('deleted_at', null)
    .single();

  if (docErr || !docRecord) {
    return errorResponse(c, 404, 'DOCUMENT_NOT_FOUND', 'Document not found or has been deleted.');
  }

  let authorized = docRecord.owner_id === user.id || profile.role === 'admin';

  if (!authorized && profile.role === 'faculty') {
    const steps = await getResolvedSteps(c.env, 'event');
    authorized = steps.some((s) => s.faculty_id === user.id);

    // A counsellor may read the proof of a student assigned to them.
    if (!authorized) {
      const { data: owner } = await supabase.from('profiles').select('counsellor_id').eq('id', docRecord.owner_id).single();
      authorized = owner?.counsellor_id === user.id;
    }

    // An active mentor may read only event proof of their current mentees.
    // Reassignment removes the active mapping, so access stops at once.
    if (!authorized && docRecord.category === 'event_proof' && docRecord.request_type === 'event') {
      authorized = await isActiveMentee(c.env, user.id, docRecord.owner_id as string);
    }
  }

  if (!authorized) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to access this document.');
  }

  const result = await downloadFromR2(c.env.R2_BUCKET, docRecord.r2_key);
  if (!result) {
    return errorResponse(c, 404, 'FILE_NOT_FOUND', 'File data is missing from storage.');
  }

  c.res.headers.set('Content-Type', docRecord.mime);
  c.res.headers.set('Cache-Control', 'private, max-age=3600');
  c.res.headers.set('X-Content-Type-Options', 'nosniff');
  const safeFilename = String(docRecord.original_filename || 'document').replace(/["\r\n]/g, '');
  c.res.headers.set('Content-Disposition', `attachment; filename="${safeFilename}"`);

  await logAudit(
    c,
    user.id,
    'DOWNLOAD_DOCUMENT',
    'documents',
    docId,
    null,
    { category: docRecord.category },
    c.req.header('CF-Connecting-IP') || ''
  );

  return new Response(result.data, { headers: c.res.headers });
});

// 3. Soft-Delete Document (only the student owner, while still Pending)
documents.delete('/:id', requireAuth, requireRole('student'), async (c) => {
  const user = c.get('authUser');
  const docId = c.req.param('id');
  const supabase = getSupabase(c.env);

  const { data: docRecord, error: docErr } = await supabase.from('documents').select('*').eq('id', docId).single();
  if (docErr || !docRecord) {
    return errorResponse(c, 404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
  }
  if (docRecord.owner_id !== user.id) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You can only delete your own documents.');
  }

  const { data: reqData } = await supabase.from('event_requests').select('status').eq('id', docRecord.request_id).single();
  if (reqData && reqData.status !== 'Pending') {
    return errorResponse(c, 400, 'REQUEST_PROCESSED', 'Documents cannot be removed once the request has moved out of Pending status.');
  }

  await supabase.from('documents').update({ deleted_at: new Date().toISOString() }).eq('id', docId);

  await logAudit(
    c,
    user.id,
    'SOFT_DELETE_DOCUMENT',
    'documents',
    docId,
    docRecord,
    { deleted_at: new Date().toISOString() },
    c.req.header('CF-Connecting-IP') || ''
  );

  return c.json({ message: 'Document has been marked deleted.' });
});

export default documents;
