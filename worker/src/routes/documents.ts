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
import {
  MAX_MEDICAL_FILE_SIZE,
  MAX_EVENT_PROOF_FILE_SIZE,
  ALLOWED_EVENT_PROOF_MIMES,
  type Env
} from '../config';
import { getResolvedSteps } from '../services/approvals';
import type { DocumentCategory } from '@cii/shared';

const documents = new Hono<{ Bindings: Env }>();

// 1. Upload Document (Student uploading own request documents)
documents.post(
  '/upload',
  requireAuth,
  requireRole('student'),
  rateLimit({ max: 20, windowSeconds: 60 }),
  async (c) => {
    const user = c.get('authUser');
    const supabase = getSupabase(c.env);

    if (!c.env.R2_BUCKET) {
      return errorResponse(
        c,
        503,
        'STORAGE_NOT_CONFIGURED',
        'Document storage is not configured yet. Please contact an administrator.'
      );
    }

    const form = await c.req.parseBody();
    const file = form['file'];
    const category = form['category'] as DocumentCategory | undefined;
    const requestIdStr = form['requestId'] as string | undefined;

    if (!file || !(file instanceof File)) {
      return errorResponse(c, 400, 'NO_FILE', 'A file is required.');
    }

    if (!category || !['medical_proof', 'event_proof'].includes(category)) {
      return errorResponse(c, 400, 'INVALID_CATEGORY', 'Category must be "medical_proof" or "event_proof".');
    }

    if (!requestIdStr) {
      return errorResponse(c, 400, 'NO_REQUEST_ID', 'requestId is required.');
    }

    // Authorization: check the request belongs to this student
    const table = category === 'medical_proof' ? 'medical_requests' : 'event_requests';
    const { data: reqData, error: reqErr } = await supabase
      .from(table)
      .select('id, status, student_id')
      .eq('id', requestIdStr)
      .eq('student_id', user.id)
      .single();

    if (reqErr || !reqData) {
      return errorResponse(c, 404, 'REQUEST_NOT_FOUND', 'Linked request not found.');
    }

    const status = (reqData as any).status;
    if (category === 'medical_proof') {
      // Can only upload medical proof while request is Pending
      if (status !== 'Pending') {
        return errorResponse(
          c,
          400,
          'INVALID_STATUS',
          'Medical proof can only be attached to a Pending medical leave request.'
        );
      }
    } else if (category === 'event_proof') {
      // Event proof can be uploaded when status is Approved or Proof Pending
      if (status !== 'Approved' && status !== 'Proof Pending') {
        return errorResponse(
          c,
          400,
          'INVALID_STATUS',
          'Event proof can only be attached to an Approved or Proof Pending event request.'
        );
      }
    }

    // Read file contents and enforce size
    const data = await file.arrayBuffer();
    const maxAllowed = category === 'medical_proof' ? MAX_MEDICAL_FILE_SIZE : MAX_EVENT_PROOF_FILE_SIZE;

    if (data.byteLength > maxAllowed) {
      const maxMB = maxAllowed / 1024 / 1024;
      return errorResponse(c, 400, 'FILE_TOO_LARGE', `File exceeds the ${maxMB} MB limit for this category.`);
    }

    // Enforce MIME & magic bytes validation
    let mimeToStore: string;
    if (category === 'medical_proof') {
      if (file.type !== 'application/pdf') {
        return errorResponse(c, 400, 'INVALID_MIME', 'Medical proof must be a PDF document.');
      }
      if (!isValidPdfMagicBytes(data)) {
        return errorResponse(c, 400, 'INVALID_FILE_SIGNATURE', 'File content is not a valid PDF (magic bytes check failed).');
      }
      mimeToStore = 'application/pdf';
    } else {
      if (!ALLOWED_EVENT_PROOF_MIMES.includes(file.type)) {
        return errorResponse(
          c,
          400,
          'INVALID_MIME',
          'Event proof must be a PDF, JPG, or PNG file (max 3 MB).'
        );
      }
      if (!isValidImageMagicBytes(data, file.type) && file.type !== 'application/pdf') {
        if (!isValidPdfMagicBytes(data)) {
          return errorResponse(
            c,
            400,
            'INVALID_FILE_SIGNATURE',
            'File content does not match the provided MIME type (magic bytes check failed).'
          );
        }
      }
      mimeToStore = file.type;
    }

    // Malware scan hook
    const scan = await scanFile(c.env, data);
    if (!scan.clean) {
      return errorResponse(c, 400, 'MALWARE_DETECTED', 'The uploaded file failed security scanning.');
    }

    // Generate secure R2 key (UUID prefix, avoids original filename)
    const uuid = crypto.randomUUID();
    const prefix = category === 'medical_proof' ? 'medical' : 'event';
    const r2Key = `${prefix}/${user.id}/${uuid}.bin`;

    // Upload to R2
    const uploadResult = await uploadToR2(c.env.R2_BUCKET, r2Key, data, mimeToStore);

    // Insert into database
    const { data: docRecord, error: dbErr } = await supabase
      .from('documents')
      .insert({
        owner_id: user.id,
        request_type: category === 'medical_proof' ? 'medical' : 'event',
        request_id: requestIdStr,
        category,
        r2_key: r2Key,
        sha256: uploadResult.sha256,
        size_bytes: uploadResult.size,
        mime: mimeToStore,
        original_filename: file.name.slice(0, 150),
        uploaded_at: new Date().toISOString()
      })
      .select()
      .single();

    if (dbErr || !docRecord) {
      return errorResponse(c, 500, 'DB_ERROR', 'Failed to register document in database.');
    }

    // Update request status if medical proof or event proof
    if (category === 'medical_proof') {
      const { data: mReq } = await supabase.from('medical_requests').select('version').eq('id', requestIdStr).single();
      if (mReq) {
        await supabase
          .from('medical_requests')
          .update({ version: (mReq as any).version + 1, updated_at: new Date().toISOString() })
          .eq('id', requestIdStr);
      }
    } else {
      const { data: eReq } = await supabase.from('event_requests').select('version').eq('id', requestIdStr).single();
      if (eReq) {
        const newStatus = status === 'Approved' ? 'Proof Pending' : 'Proof Pending';
        await supabase
          .from('event_requests')
          .update({
            status: newStatus,
            version: (eReq as any).version + 1,
            updated_at: new Date().toISOString()
          })
          .eq('id', requestIdStr);
      }
    }

    await logAudit(
      c.env,
      user.id,
      'UPLOAD_DOCUMENT',
      'documents',
      docRecord.id,
      null,
      { category, r2_key: r2Key, size_bytes: uploadResult.size, mime: mimeToStore },
      c.req.header('CF-Connecting-IP') || ''
    );

    return c.json({ success: true, document: docRecord }, 201);
  }
);

// 2. Download Document (Private streaming via Worker)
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

  // Authorization gate
  let authorized = false;
  if (docRecord.owner_id === user.id) {
    authorized = true;
  }

  if (profile.role === 'admin') {
    authorized = true;
  }

  if (!authorized && profile.role === 'faculty') {
    const requestType = docRecord.category === 'medical_proof' ? 'medical' : 'event';
    const steps = await getResolvedSteps(c.env, requestType);
    authorized = steps.some((s) => s.faculty_id === user.id);

    // A counsellor may read the proof of a student assigned to them.
    if (!authorized && profile.is_counsellor) {
      const { data: owner } = await supabase
        .from('profiles')
        .select('counsellor_id')
        .eq('id', docRecord.owner_id)
        .single();
      authorized = owner?.counsellor_id === user.id;
    }
  }

  if (!authorized) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You do not have permission to access this document.');
  }

  const result = await downloadFromR2(c.env.R2_BUCKET, docRecord.r2_key);
  if (!result) {
    return errorResponse(c, 404, 'FILE_NOT_FOUND', 'File data is missing from storage.');
  }

  const mime = docRecord.mime;
  c.res.headers.set('Content-Type', mime);

  // Security & caching: Medical files must never be cached
  if (docRecord.category === 'medical_proof') {
    c.res.headers.set('Cache-Control', 'private, no-store');
  } else {
    c.res.headers.set('Cache-Control', 'private, max-age=3600');
  }
  c.res.headers.set('X-Content-Type-Options', 'nosniff');

  const safeFilename = docRecord.original_filename || 'document';
  c.res.headers.set('Content-Disposition', `attachment; filename="${safeFilename}"`);

  await logAudit(
    c.env,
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

// 3. Soft-Delete Document (Only Student Owner, if still Pending)
documents.delete('/:id', requireAuth, requireRole('student'), async (c) => {
  const user = c.get('authUser');
  const docId = c.req.param('id');
  const supabase = getSupabase(c.env);

  const { data: docRecord, error: docErr } = await supabase
    .from('documents')
    .select('*')
    .eq('id', docId)
    .single();

  if (docErr || !docRecord) {
    return errorResponse(c, 404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
  }

  if (docRecord.owner_id !== user.id) {
    return errorResponse(c, 403, 'FORBIDDEN', 'You can only delete your own documents.');
  }

  // Verify linked request status allows document withdrawal
  const table = docRecord.request_type === 'medical' ? 'medical_requests' : 'event_requests';
  const { data: reqData } = await supabase.from(table).select('status').eq('id', docRecord.request_id).single();

  if (reqData && reqData.status !== 'Pending') {
    return errorResponse(
      c,
      400,
      'REQUEST_PROCESSED',
      'Documents cannot be removed once the request has moved out of Pending status.'
    );
  }

  // Soft-delete only
  await supabase.from('documents').update({ deleted_at: new Date().toISOString() }).eq('id', docId);

  await logAudit(
    c.env,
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
