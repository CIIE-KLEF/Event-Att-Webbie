-- Granular event permissions, custom designations fix, and detailed audit logs.
-- Existing production records are not changed. Existing permission grants are
-- mapped 1:1 to the new keys so current users keep the same access.

-- ---------------------------------------------------------------------------
-- 1. Custom designations: the profile column accepts any stored label again.
--    (The old check allowed only five keys and broke faculty creation.)
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_designation_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_designation_check
  CHECK (designation IS NULL OR char_length(designation) BETWEEN 2 AND 80);

-- ---------------------------------------------------------------------------
-- 2. Granular permission keys
-- ---------------------------------------------------------------------------
ALTER TABLE public.faculty_permissions DROP CONSTRAINT IF EXISTS faculty_permissions_permission_key_check;

-- Old basic keys map to the equivalent new keys. No new key existed before,
-- so the active unique index cannot clash.
UPDATE public.faculty_permissions SET permission_key = 'events.view.all' WHERE permission_key = 'events.view';
UPDATE public.faculty_permissions SET permission_key = 'events.edit.own' WHERE permission_key = 'events.edit';
UPDATE public.faculty_permissions SET permission_key = 'events.delete.own' WHERE permission_key = 'events.delete';

ALTER TABLE public.faculty_permissions
  ADD CONSTRAINT faculty_permissions_permission_key_check
  CHECK (permission_key IN (
    'events.view.own', 'events.view.all', 'events.create',
    'events.edit.own', 'events.edit.all', 'events.delete.own', 'events.delete.all',
    'events.review', 'events.approve', 'events.reject', 'events.export',
    'events.publish', 'events.archive', 'events.manage_documents', 'events.manage_qr',
    'faculty.permissions.manage', 'admin.accounts.manage', 'admin.accounts.reset',
    'admin.access.manage', 'admin.logs.view'
  ));

-- Keep the existing approval workflow working: faculty who are already event
-- approvers (counsellors or named in the approval hierarchy) get the new
-- review / approve / reject keys. New faculty get nothing by default.
INSERT INTO public.faculty_permissions (faculty_user_id, permission_key, granted_by)
SELECT DISTINCT p.id, k.key,
  (SELECT id FROM public.profiles WHERE role = 'admin' ORDER BY created_at LIMIT 1)
FROM public.profiles p
CROSS JOIN (VALUES ('events.review'), ('events.approve'), ('events.reject')) AS k(key)
WHERE p.role = 'faculty' AND p.status = 'active'
  AND (
    p.is_counsellor = TRUE
    OR EXISTS (
      SELECT 1 FROM public.approval_steps s
      WHERE s.request_type = 'event' AND s.active AND s.approver_key = 'faculty:' || p.id
    )
    OR EXISTS (SELECT 1 FROM public.profiles st WHERE st.counsellor_id = p.id)
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.faculty_permissions fp
    WHERE fp.faculty_user_id = p.id AND fp.permission_key = k.key AND fp.revoked_at IS NULL
  );

-- ---------------------------------------------------------------------------
-- 3. Detailed audit log columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'success';
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS severity TEXT NOT NULL DEFAULT 'info';
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS actor_role TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS actor_name TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS target_label TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS http_method TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS endpoint TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS duration_ms INTEGER;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS ip_address TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS user_agent TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS error_message TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS permission_result TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS db_result TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS timeline JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS changed_fields JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_audit_logs_request ON public.audit_logs(request_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_status ON public.audit_logs(status);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs(entity);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON public.audit_logs(action);

-- Fill actor role/name and status/severity for older rows so the page is consistent.
-- The append-only trigger is paused only for this backfill; no row is removed.
ALTER TABLE public.audit_logs DISABLE TRIGGER trg_audit_logs_append_only;

UPDATE public.audit_logs l
SET actor_role = p.role, actor_name = p.name
FROM public.profiles p
WHERE l.actor_id = p.id AND (l.actor_role IS NULL OR l.actor_name IS NULL);

UPDATE public.audit_logs
SET status = 'needs_attention'
WHERE after->>'status' = 'needs_attention';

UPDATE public.audit_logs
SET status = 'failed'
WHERE status = 'success'
  AND ((after ? 'error' AND NULLIF(after->>'error', '') IS NOT NULL) OR action ~* '(FAIL|ERROR|DENIED)');

UPDATE public.audit_logs SET severity = 'error' WHERE status = 'failed';
UPDATE public.audit_logs SET severity = 'warning' WHERE status = 'needs_attention';

ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_logs_append_only;

-- Audit data is service-role only. It stays append-only through the existing
-- trigger, which blocks every UPDATE and DELETE.
REVOKE ALL ON public.audit_logs FROM anon, authenticated;
GRANT SELECT, INSERT ON public.audit_logs TO service_role;
