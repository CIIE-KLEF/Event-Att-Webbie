-- Counsellor management: academic designations, counsellor flag, faculty
-- onboarding with mandatory MFA, private approval comments, and tighter grants.

-- ---------------------------------------------------------------------------
-- 1. Academic designations and counsellor flag
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS designation TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_counsellor BOOLEAN NOT NULL DEFAULT FALSE;

-- Convert the old role-style values into academic designations.
UPDATE public.profiles p
SET designation = CASE p.faculty_designation::text
    WHEN 'student_counsellor' THEN 'assistant_professor'
    WHEN 'laukya' THEN 'associate_professor'
    WHEN 'raju' THEN 'professor'
    WHEN 'suresh' THEN 'hod'
    WHEN 'general_faculty' THEN 'assistant_professor'
    ELSE 'assistant_professor'
  END,
  is_counsellor = (p.faculty_designation::text = 'student_counsellor')
WHERE p.role = 'faculty' AND p.designation IS NULL;

-- Every assigned counsellor must carry the counsellor flag.
UPDATE public.profiles
SET is_counsellor = TRUE
WHERE id IN (SELECT counsellor_id FROM public.profiles WHERE counsellor_id IS NOT NULL);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_designation_check') THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_designation_check
      CHECK (
        designation IS NULL OR designation IN
          ('professor', 'hod', 'assistant_professor', 'deputy_hod', 'associate_professor')
      );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Faculty onboarding and MFA state
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS temp_password_digest TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS temp_password_expires_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS mfa_secret TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS mfa_enrolled_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS mfa_recovery_codes JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

-- Existing faculty must complete the mandatory onboarding before dashboard use.
UPDATE public.profiles
SET must_change_password = TRUE
WHERE role = 'faculty' AND must_change_password = FALSE AND onboarding_completed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_counsellor_flag ON public.profiles(is_counsellor);
CREATE INDEX IF NOT EXISTS idx_profiles_designation ON public.profiles(designation);

-- ---------------------------------------------------------------------------
-- 3. Private approval comments and a separate student-visible response
-- ---------------------------------------------------------------------------
ALTER TABLE public.approvals ADD COLUMN IF NOT EXISTS public_response TEXT;

-- Approvals are the most sensitive records. The Worker uses the service role;
-- the browser must never read them directly (comments would leak).
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.approvals FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Rewrite old designation keys in the approval hierarchy to faculty:<uuid>
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
  v_faculty UUID;
BEGIN
  FOR r IN
    SELECT id, request_type, approver_key
    FROM public.approval_steps
    WHERE approver_key NOT LIKE 'faculty:%'
  LOOP
    v_faculty := NULL;

    IF r.approver_key = 'student_counsellor' THEN
      SELECT id INTO v_faculty FROM public.profiles
      WHERE is_counsellor AND role IN ('faculty', 'admin') AND status = 'active'
      ORDER BY created_at LIMIT 1;
    ELSIF r.approver_key = 'laukya' THEN
      SELECT id INTO v_faculty FROM public.profiles
      WHERE designation = 'associate_professor' AND role = 'faculty' AND status = 'active'
      ORDER BY created_at LIMIT 1;
    ELSIF r.approver_key = 'raju' THEN
      SELECT id INTO v_faculty FROM public.profiles
      WHERE designation = 'professor' AND role = 'faculty' AND status = 'active'
      ORDER BY created_at LIMIT 1;
    ELSIF r.approver_key = 'suresh' THEN
      SELECT id INTO v_faculty FROM public.profiles
      WHERE designation = 'hod' AND role = 'faculty' AND status = 'active'
      ORDER BY created_at LIMIT 1;
    END IF;

    IF v_faculty IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.approval_steps
         WHERE request_type = r.request_type AND approver_key = 'faculty:' || v_faculty
       ) THEN
      UPDATE public.approval_steps
      SET approver_key = 'faculty:' || v_faculty, updated_at = NOW()
      WHERE id = r.id;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Decision function with a private comment and a public response
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.process_request_decision(request_type, uuid, uuid, text, decision_type, text, int, boolean);
DROP FUNCTION IF EXISTS public.process_request_decision(request_type, uuid, uuid, faculty_designation, decision_type, text, int, boolean);

CREATE OR REPLACE FUNCTION public.process_request_decision(
  p_request_type request_type,
  p_request_id UUID,
  p_approver_id UUID,
  p_approver_key TEXT,
  p_decision decision_type,
  p_comment TEXT,
  p_expected_version INT,
  p_single_rejection_rejects BOOLEAN DEFAULT TRUE,
  p_public_response TEXT DEFAULT NULL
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
    request_type, request_id, approver_id, approver_role, approver_key,
    decision, comment, public_response, decided_at
  )
  VALUES (
    p_request_type, p_request_id, p_approver_id, v_role, p_approver_key,
    p_decision, p_comment, p_public_response, NOW()
  )
  ON CONFLICT (request_type, request_id, approver_key)
  DO UPDATE SET
    approver_id = EXCLUDED.approver_id,
    approver_role = EXCLUDED.approver_role,
    decision = EXCLUDED.decision,
    comment = EXCLUDED.comment,
    public_response = EXCLUDED.public_response,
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

-- The browser must never be able to write decisions directly.
REVOKE ALL ON FUNCTION public.process_request_decision(request_type, uuid, uuid, text, decision_type, text, int, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_request_decision(request_type, uuid, uuid, text, decision_type, text, int, boolean, text) TO service_role;

REVOKE ALL ON FUNCTION public.mark_event_completed(uuid, uuid, int, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_event_completed(uuid, uuid, int, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Row level security follows the counsellor flag
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Faculty can view all student profiles" ON public.profiles;
DROP POLICY IF EXISTS "Faculty can view assigned students" ON public.profiles;
CREATE POLICY "Faculty can view assigned students"
  ON public.profiles FOR SELECT
  USING (
    get_current_role() = 'admin'
    OR (get_current_role() = 'faculty' AND counsellor_id = auth.uid())
  );

DROP POLICY IF EXISTS "Medical approvers and Admin can view medical requests" ON public.medical_requests;
CREATE POLICY "Medical approvers and Admin can view medical requests"
  ON public.medical_requests FOR SELECT
  USING (
    (
      get_current_role() = 'admin' OR
      (
        get_current_role() = 'faculty' AND EXISTS (
          SELECT 1 FROM public.approval_steps s
          WHERE s.request_type = 'medical' AND s.active
            AND s.approver_key = 'faculty:' || auth.uid()
        )
      )
    ) AND deleted_at IS NULL
  );

DROP POLICY IF EXISTS "Authorized faculty and admin view medical proof" ON public.documents;
CREATE POLICY "Authorized faculty and admin view medical proof"
  ON public.documents FOR SELECT
  USING (
    category = 'medical_proof' AND deleted_at IS NULL AND (
      auth.uid() = owner_id OR
      get_current_role() = 'admin' OR
      (
        get_current_role() = 'faculty' AND EXISTS (
          SELECT 1 FROM public.approval_steps s
          WHERE s.request_type = 'medical' AND s.active
            AND s.approver_key = 'faculty:' || auth.uid()
        )
      )
    )
  );

DROP POLICY IF EXISTS "Authorized faculty and admin view event proof" ON public.documents;
CREATE POLICY "Authorized faculty and admin view event proof"
  ON public.documents FOR SELECT
  USING (
    category = 'event_proof' AND deleted_at IS NULL AND (
      auth.uid() = owner_id OR
      get_current_role() = 'admin' OR
      (
        get_current_role() = 'faculty' AND EXISTS (
          SELECT 1 FROM public.approval_steps s
          WHERE s.request_type = 'event' AND s.active
            AND s.approver_key = 'faculty:' || auth.uid()
        )
      )
    )
  );

-- Onboarding and MFA columns are readable only through the Worker.
REVOKE SELECT (mfa_secret, mfa_recovery_codes, temp_password_digest) ON public.profiles FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.idempotency_keys FROM anon, authenticated;
