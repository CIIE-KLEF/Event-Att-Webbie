-- Student / faculty profile details, event team details, editable approval
-- hierarchy, and admin import support.

-- ---------------------------------------------------------------------------
-- 1. Profile detail columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS student_id TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS year TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS emp_id TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS team_name TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS counsellor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

UPDATE public.profiles p
SET email = u.email
FROM auth.users u
WHERE p.id = u.id AND (p.email IS NULL OR p.email = '');

CREATE INDEX IF NOT EXISTS idx_profiles_counsellor ON public.profiles(counsellor_id);
CREATE INDEX IF NOT EXISTS idx_profiles_student_id ON public.profiles(student_id);

-- ---------------------------------------------------------------------------
-- 2. Event and medical request detail columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS requester_name TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS requester_id TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS requester_phone TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS requester_year TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS team_name TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS team_leader_name TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS team_leader_id TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS team_leader_phone TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS team_leader_year TEXT;
ALTER TABLE public.event_requests ADD COLUMN IF NOT EXISTS members JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.medical_requests ADD COLUMN IF NOT EXISTS patient_name TEXT;
ALTER TABLE public.medical_requests ADD COLUMN IF NOT EXISTS patient_id TEXT;
ALTER TABLE public.medical_requests ADD COLUMN IF NOT EXISTS patient_phone TEXT;
ALTER TABLE public.medical_requests ADD COLUMN IF NOT EXISTS patient_year TEXT;

-- ---------------------------------------------------------------------------
-- 3. Editable approval hierarchy
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.approval_steps (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  request_type request_type NOT NULL,
  step_order INT NOT NULL DEFAULT 1,
  -- Either a faculty designation ('student_counsellor', 'laukya', ...) or
  -- 'faculty:<uuid>' for one named faculty member.
  approver_key TEXT NOT NULL,
  -- Name shown to students on the approval timeline.
  call_sign TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_approval_step_key UNIQUE (request_type, approver_key)
);

INSERT INTO public.approval_steps (request_type, step_order, approver_key, call_sign)
VALUES
  ('event', 1, 'student_counsellor', 'Student Counsellor'),
  ('event', 2, 'laukya', 'Prof. Laukya'),
  ('event', 3, 'raju', 'Prof. Raju'),
  ('medical', 1, 'student_counsellor', 'Student Counsellor'),
  ('medical', 2, 'raju', 'Prof. Raju'),
  ('medical', 3, 'suresh', 'Dr. Suresh')
ON CONFLICT (request_type, approver_key) DO NOTHING;

ALTER TABLE public.approval_steps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Everyone can read approval steps" ON public.approval_steps;
CREATE POLICY "Everyone can read approval steps"
  ON public.approval_steps FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Admins can manage approval steps" ON public.approval_steps;
CREATE POLICY "Admins can manage approval steps"
  ON public.approval_steps FOR ALL
  USING (get_current_role() = 'admin');

GRANT ALL ON public.approval_steps TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Approvals keyed by step instead of a fixed role
-- ---------------------------------------------------------------------------
ALTER TABLE public.approvals ADD COLUMN IF NOT EXISTS approver_key TEXT;
UPDATE public.approvals SET approver_key = approver_role::text WHERE approver_key IS NULL;

ALTER TABLE public.approvals ALTER COLUMN approver_role DROP NOT NULL;
ALTER TABLE public.approvals ALTER COLUMN approver_key SET NOT NULL;

ALTER TABLE public.approvals DROP CONSTRAINT IF EXISTS unique_approval_per_role;
ALTER TABLE public.approvals DROP CONSTRAINT IF EXISTS unique_approval_per_key;
ALTER TABLE public.approvals ADD CONSTRAINT unique_approval_per_key
  UNIQUE (request_type, request_id, approver_key);

CREATE INDEX IF NOT EXISTS idx_approvals_key ON public.approvals(approver_key);

-- ---------------------------------------------------------------------------
-- 5. Status functions now follow the editable steps
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.derive_event_status(p_request_id UUID)
RETURNS request_status AS $$
DECLARE
  v_has_rejection BOOLEAN;
  v_required INT;
  v_approved_count INT;
  v_has_proof BOOLEAN;
  v_current_status request_status;
BEGIN
  SELECT status INTO v_current_status FROM public.event_requests WHERE id = p_request_id;
  IF v_current_status = 'Completed' THEN
    RETURN 'Completed';
  END IF;

  SELECT COUNT(*) INTO v_required
  FROM public.approval_steps
  WHERE request_type = 'event' AND active = TRUE;
  IF v_required = 0 THEN
    v_required := 3;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.approvals a
    JOIN public.approval_steps s
      ON s.request_type = 'event' AND s.active = TRUE AND s.approver_key = a.approver_key
    WHERE a.request_type = 'event' AND a.request_id = p_request_id AND a.decision = 'rejected'
  ) INTO v_has_rejection;

  IF v_has_rejection THEN
    RETURN 'Rejected';
  END IF;

  SELECT COUNT(DISTINCT a.approver_key) INTO v_approved_count
  FROM public.approvals a
  JOIN public.approval_steps s
    ON s.request_type = 'event' AND s.active = TRUE AND s.approver_key = a.approver_key
  WHERE a.request_type = 'event' AND a.request_id = p_request_id AND a.decision = 'approved';

  IF v_approved_count >= v_required THEN
    SELECT EXISTS (
      SELECT 1 FROM public.documents
      WHERE request_type = 'event' AND request_id = p_request_id
        AND category = 'event_proof' AND deleted_at IS NULL
    ) INTO v_has_proof;

    IF v_has_proof THEN
      RETURN 'Proof Pending';
    ELSE
      RETURN 'Approved';
    END IF;
  ELSIF v_approved_count > 0 THEN
    RETURN 'Partially Approved';
  ELSE
    RETURN 'Pending';
  END IF;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.derive_medical_status(
  p_request_id UUID,
  p_single_rejection_rejects BOOLEAN DEFAULT TRUE
)
RETURNS request_status AS $$
DECLARE
  v_has_approval BOOLEAN;
  v_has_rejection BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.approvals a
    JOIN public.approval_steps s
      ON s.request_type = 'medical' AND s.active = TRUE AND s.approver_key = a.approver_key
    WHERE a.request_type = 'medical' AND a.request_id = p_request_id AND a.decision = 'approved'
  ) INTO v_has_approval;

  IF v_has_approval THEN
    RETURN 'Approved';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.approvals a
    JOIN public.approval_steps s
      ON s.request_type = 'medical' AND s.active = TRUE AND s.approver_key = a.approver_key
    WHERE a.request_type = 'medical' AND a.request_id = p_request_id AND a.decision = 'rejected'
  ) INTO v_has_rejection;

  IF v_has_rejection AND p_single_rejection_rejects THEN
    RETURN 'Rejected';
  END IF;

  RETURN 'Pending';
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

-- New decision function keyed by approval step.
DROP FUNCTION IF EXISTS public.process_request_decision(request_type, uuid, uuid, faculty_designation, decision_type, text, int, boolean);

CREATE OR REPLACE FUNCTION public.process_request_decision(
  p_request_type request_type,
  p_request_id UUID,
  p_approver_id UUID,
  p_approver_key TEXT,
  p_decision decision_type,
  p_comment TEXT,
  p_expected_version INT,
  p_single_rejection_rejects BOOLEAN DEFAULT TRUE
)
RETURNS JSONB AS $$
DECLARE
  v_current_version INT;
  v_new_version INT;
  v_current_status request_status;
  v_new_status request_status;
  v_result JSONB;
  v_role faculty_designation;
BEGIN
  IF p_request_type = 'event' THEN
    SELECT version, status INTO v_current_version, v_current_status
    FROM public.event_requests
    WHERE id = p_request_id AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'EVENT_REQUEST_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
  ELSIF p_request_type = 'medical' THEN
    SELECT version, status INTO v_current_version, v_current_status
    FROM public.medical_requests
    WHERE id = p_request_id AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MEDICAL_REQUEST_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    RAISE EXCEPTION 'INVALID_REQUEST_TYPE' USING ERRCODE = 'P0001';
  END IF;

  IF v_current_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_MISMATCH: Current version is %, expected %', v_current_version, p_expected_version
      USING ERRCODE = 'P0003';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.approval_steps
    WHERE request_type = p_request_type AND approver_key = p_approver_key AND active = TRUE
  ) THEN
    RAISE EXCEPTION 'INVALID_APPROVER_STEP' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    v_role := p_approver_key::faculty_designation;
  EXCEPTION WHEN others THEN
    v_role := NULL;
  END;

  INSERT INTO public.approvals (
    request_type, request_id, approver_id, approver_role, approver_key, decision, comment, decided_at
  )
  VALUES (
    p_request_type, p_request_id, p_approver_id, v_role, p_approver_key, p_decision, p_comment, NOW()
  )
  ON CONFLICT (request_type, request_id, approver_key)
  DO UPDATE SET
    approver_id = EXCLUDED.approver_id,
    approver_role = EXCLUDED.approver_role,
    decision = EXCLUDED.decision,
    comment = EXCLUDED.comment,
    decided_at = NOW();

  IF p_request_type = 'event' THEN
    v_new_status := public.derive_event_status(p_request_id);
  ELSE
    v_new_status := public.derive_medical_status(p_request_id, p_single_rejection_rejects);
  END IF;

  v_new_version := v_current_version + 1;

  IF p_request_type = 'event' THEN
    UPDATE public.event_requests
    SET status = v_new_status, version = v_new_version, updated_at = NOW()
    WHERE id = p_request_id;
  ELSE
    UPDATE public.medical_requests
    SET status = v_new_status, version = v_new_version, updated_at = NOW()
    WHERE id = p_request_id;
  END IF;

  v_result := jsonb_build_object(
    'requestId', p_request_id,
    'requestType', p_request_type,
    'previousStatus', v_current_status,
    'newStatus', v_new_status,
    'version', v_new_version,
    'decidedAt', NOW()
  );

  RETURN v_result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
