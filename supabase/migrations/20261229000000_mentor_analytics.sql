-- Batch-wise event participation analytics and mentor-mentee management.
-- Scope: Y23, Y24 and Y25 students only. Existing production rows are kept.
-- New tables are service-role only; the Worker API enforces every rule and
-- database triggers enforce the same rules for direct writes.

-- ---------------------------------------------------------------------------
-- 1. Event request additions: category and verified-completed time
-- ---------------------------------------------------------------------------
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS event_category TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

UPDATE public.event_requests
SET completed_at = updated_at
WHERE status = 'Completed' AND completed_at IS NULL;

-- Mark completed now records the verification time.
CREATE OR REPLACE FUNCTION public.mark_event_completed(
  p_request_id UUID,
  p_reviewer_id UUID,
  p_expected_version INT,
  p_comment TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_current_version INT;
  v_new_version INT;
  v_current_status request_status;
BEGIN
  SELECT version, status INTO v_current_version, v_current_status
  FROM public.event_requests
  WHERE id = p_request_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'EVENT_REQUEST_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_current_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_MISMATCH: Current version is %, expected %', v_current_version, p_expected_version
      USING ERRCODE = 'P0003';
  END IF;

  v_new_version := v_current_version + 1;

  UPDATE public.event_requests
  SET status = 'Completed',
      completed_at = NOW(),
      version = v_new_version,
      updated_at = NOW()
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'requestId', p_request_id,
    'newStatus', 'Completed',
    'version', v_new_version,
    'updatedAt', NOW()
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.mark_event_completed(uuid, uuid, int, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_event_completed(uuid, uuid, int, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Mentor mappings (one active primary mentor per student; history kept)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_mappings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mentor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unassigned_at TIMESTAMPTZ,
  unassigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  note TEXT
);

-- One active primary mentor per student. This blocks duplicate mappings.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_primary_mentor
  ON public.mentor_mappings(student_id) WHERE active AND is_primary;
CREATE INDEX IF NOT EXISTS idx_mentor_mappings_mentor ON public.mentor_mappings(mentor_id) WHERE active;
CREATE INDEX IF NOT EXISTS idx_mentor_mappings_student ON public.mentor_mappings(student_id);
CREATE INDEX IF NOT EXISTS idx_mentor_mappings_assigned ON public.mentor_mappings(assigned_at DESC);

-- Eligibility helper: Y23/Y24/Y25 by profile year, else by registration ID prefix.
CREATE OR REPLACE FUNCTION public.is_eligible_batch(p_year TEXT, p_student_id TEXT)
RETURNS BOOLEAN AS $$
DECLARE
  v_year TEXT;
  v_id TEXT;
BEGIN
  v_year := UPPER(BTRIM(COALESCE(p_year, '')));
  IF v_year IN ('Y23', 'Y24', 'Y25') THEN
    RETURN TRUE;
  END IF;
  -- A verified profile year outside Y23/Y24/Y25 is respected.
  IF v_year <> '' THEN
    RETURN FALSE;
  END IF;
  v_id := REGEXP_REPLACE(COALESCE(p_student_id, ''), '[^0-9]', '', 'g');
  RETURN LEFT(v_id, 2) IN ('23', '24', '25');
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Database-level guard: student must be an eligible Y23-25 student and the
-- mentor must be an active faculty account.
CREATE OR REPLACE FUNCTION public.validate_mentor_mapping()
RETURNS trigger AS $$
DECLARE
  v_student RECORD;
  v_mentor RECORD;
BEGIN
  SELECT id, role, year, student_id, status INTO v_student
  FROM public.profiles WHERE id = NEW.student_id;
  IF NOT FOUND OR v_student.role <> 'student' THEN
    RAISE EXCEPTION 'INVALID_MENTEE: the student account does not exist';
  END IF;
  IF NOT public.is_eligible_batch(v_student.year, v_student.student_id) THEN
    RAISE EXCEPTION 'INELIGIBLE_BATCH: mentor mapping is limited to Y23, Y24 and Y25 students';
  END IF;
  IF NEW.mentor_id = NEW.student_id THEN
    RAISE EXCEPTION 'INVALID_MENTOR: a student cannot be their own mentor';
  END IF;

  SELECT id, role, status INTO v_mentor
  FROM public.profiles WHERE id = NEW.mentor_id;
  IF NOT FOUND OR v_mentor.role <> 'faculty' THEN
    RAISE EXCEPTION 'INVALID_MENTOR: the mentor must be an existing faculty account';
  END IF;
  IF v_mentor.status <> 'active' THEN
    RAISE EXCEPTION 'INVALID_MENTOR: the mentor account is not active';
  END IF;

  IF NEW.active THEN
    NEW.is_primary := TRUE;
    IF NEW.unassigned_at IS NOT NULL THEN
      NEW.unassigned_at := NULL;
      NEW.unassigned_by := NULL;
    END IF;
  ELSE
    IF NEW.unassigned_at IS NULL THEN
      NEW.unassigned_at := NOW();
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_mentor_mapping ON public.mentor_mappings;
CREATE TRIGGER trg_validate_mentor_mapping
  BEFORE INSERT OR UPDATE ON public.mentor_mappings
  FOR EACH ROW EXECUTE FUNCTION public.validate_mentor_mapping();

ALTER TABLE public.mentor_mappings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mentor_mappings FROM anon, authenticated;
GRANT ALL ON public.mentor_mappings TO service_role;

-- Seed from the existing counsellor assignment where one exists (idempotent).
INSERT INTO public.mentor_mappings (student_id, mentor_id, is_primary, active, assigned_by, assigned_at, note)
SELECT p.id, p.counsellor_id, TRUE, TRUE, NULL, NOW(), 'Seeded from existing counsellor assignment'
FROM public.profiles p
JOIN public.profiles m ON m.id = p.counsellor_id
WHERE p.role = 'student'
  AND p.status = 'active'
  AND p.counsellor_id IS NOT NULL
  AND m.role = 'faculty'
  AND m.status = 'active'
  AND public.is_eligible_batch(p.year, p.student_id)
  AND NOT EXISTS (
    SELECT 1 FROM public.mentor_mappings mm
    WHERE mm.student_id = p.id AND mm.active AND mm.is_primary
  );

-- ---------------------------------------------------------------------------
-- 3. In-app notifications (deduplicated; the browser never reads this table
--    directly, the Worker returns only the signed-in user's own rows)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT,
  dedupe_key TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_notification_dedupe UNIQUE (dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON public.notifications(user_id) WHERE read_at IS NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notifications FROM anon, authenticated;
GRANT ALL ON public.notifications TO service_role;
