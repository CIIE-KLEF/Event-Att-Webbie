-- Faculty dashboard, analytics batch scope and mentor access keys.
-- Additive only: no rows are removed or changed except new grant rows.
-- Faculty get NO dashboard or analytics access by default. Mentors keep the
-- access they already have (mentor keys are backfilled for active mentors).

ALTER TABLE public.faculty_permissions DROP CONSTRAINT IF EXISTS faculty_permissions_permission_key_check;

ALTER TABLE public.faculty_permissions
  ADD CONSTRAINT faculty_permissions_permission_key_check
  CHECK (permission_key IN (
    'events.view.own', 'events.view.all', 'events.create',
    'events.edit.own', 'events.edit.all', 'events.delete.own', 'events.delete.all',
    'events.review', 'events.approve', 'events.reject', 'events.export',
    'events.publish', 'events.archive', 'events.manage_documents', 'events.manage_qr',
    'faculty.permissions.manage', 'admin.accounts.manage', 'admin.accounts.reset',
    'admin.access.manage', 'admin.logs.view',
    'faculty.dashboard.view', 'analytics.view',
    'analytics.batch.Y23', 'analytics.batch.Y24', 'analytics.batch.Y25',
    'mentor.dashboard.view', 'mentor.team_events.view'
  ));

-- Existing mentors (faculty with an active primary mapping) keep their mentee
-- dashboard and team view. Idempotent: skips keys already actively granted.
INSERT INTO public.faculty_permissions (faculty_user_id, permission_key, granted_by)
SELECT DISTINCT mm.mentor_id, k.key, NULL::uuid
FROM public.mentor_mappings mm
JOIN public.profiles p ON p.id = mm.mentor_id AND p.role = 'faculty'
CROSS JOIN (VALUES ('mentor.dashboard.view'), ('mentor.team_events.view')) AS k(key)
WHERE mm.active AND mm.is_primary
  AND NOT EXISTS (
    SELECT 1 FROM public.faculty_permissions fp
    WHERE fp.faculty_user_id = mm.mentor_id
      AND fp.permission_key = k.key
      AND fp.revoked_at IS NULL
  );
