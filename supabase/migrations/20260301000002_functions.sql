-- Function to derive event request status from approvals
CREATE OR REPLACE FUNCTION public.derive_event_status(p_request_id UUID)
RETURNS request_status AS $$
DECLARE
  v_has_rejection BOOLEAN;
  v_approved_count INT;
  v_has_proof BOOLEAN;
  v_current_status request_status;
BEGIN
  -- Check if current status is Completed
  SELECT status INTO v_current_status FROM public.event_requests WHERE id = p_request_id;
  IF v_current_status = 'Completed' THEN
    RETURN 'Completed';
  END IF;

  -- Check rejections
  SELECT EXISTS (
    SELECT 1 FROM public.approvals
    WHERE request_type = 'event' AND request_id = p_request_id AND decision = 'rejected'
  ) INTO v_has_rejection;

  IF v_has_rejection THEN
    RETURN 'Rejected';
  END IF;

  -- Count approvals among the 3 required roles (student_counsellor, laukya, raju)
  SELECT COUNT(DISTINCT approver_role) INTO v_approved_count
  FROM public.approvals
  WHERE request_type = 'event'
    AND request_id = p_request_id
    AND decision = 'approved'
    AND approver_role IN ('student_counsellor', 'laukya', 'raju');

  IF v_approved_count >= 3 THEN
    -- Check if proof is already uploaded
    SELECT EXISTS (
      SELECT 1 FROM public.documents
      WHERE request_type = 'event' AND request_id = p_request_id AND category = 'event_proof' AND deleted_at IS NULL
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

-- Function to derive medical request status from approvals
-- Feature flag default: Single rejection rejects immediately (single_rejection_rejects = TRUE)
CREATE OR REPLACE FUNCTION public.derive_medical_status(
  p_request_id UUID,
  p_single_rejection_rejects BOOLEAN DEFAULT TRUE
)
RETURNS request_status AS $$
DECLARE
  v_has_approval BOOLEAN;
  v_has_rejection BOOLEAN;
BEGIN
  -- Check eligible medical approvers: student_counsellor, raju, suresh
  SELECT EXISTS (
    SELECT 1 FROM public.approvals
    WHERE request_type = 'medical'
      AND request_id = p_request_id
      AND decision = 'approved'
      AND approver_role IN ('student_counsellor', 'raju', 'suresh')
  ) INTO v_has_approval;

  IF v_has_approval THEN
    RETURN 'Approved';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.approvals
    WHERE request_type = 'medical'
      AND request_id = p_request_id
      AND decision = 'rejected'
      AND approver_role IN ('student_counsellor', 'raju', 'suresh')
  ) INTO v_has_rejection;

  IF v_has_rejection AND p_single_rejection_rejects THEN
    RETURN 'Rejected';
  END IF;

  RETURN 'Pending';
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

-- Atomic approval transaction function with Optimistic Concurrency Control
CREATE OR REPLACE FUNCTION public.process_request_decision(
  p_request_type request_type,
  p_request_id UUID,
  p_approver_id UUID,
  p_approver_role faculty_designation,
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
  v_existing_approval_id UUID;
  v_result JSONB;
BEGIN
  -- 1. Check & Lock request record depending on type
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

  -- 2. Optimistic Concurrency Check (Version Mismatch -> HTTP 409 Conflict equivalent)
  IF v_current_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_MISMATCH: Current version is %, expected %', v_current_version, p_expected_version
      USING ERRCODE = 'P0003';
  END IF;

  -- 3. Insert or Update Approval (Idempotent per request_type, request_id, approver_role)
  INSERT INTO public.approvals (
    request_type,
    request_id,
    approver_id,
    approver_role,
    decision,
    comment,
    decided_at
  )
  VALUES (
    p_request_type,
    p_request_id,
    p_approver_id,
    p_approver_role,
    p_decision,
    p_comment,
    NOW()
  )
  ON CONFLICT (request_type, request_id, approver_role)
  DO UPDATE SET
    approver_id = EXCLUDED.approver_id,
    decision = EXCLUDED.decision,
    comment = EXCLUDED.comment,
    decided_at = NOW();

  -- 4. Derive New Status
  IF p_request_type = 'event' THEN
    v_new_status := public.derive_event_status(p_request_id);
    v_new_version := v_current_version + 1;

    UPDATE public.event_requests
    SET status = v_new_status,
        version = v_new_version,
        updated_at = NOW()
    WHERE id = p_request_id;
  ELSIF p_request_type = 'medical' THEN
    v_new_status := public.derive_medical_status(p_request_id, p_single_rejection_rejects);
    v_new_version := v_current_version + 1;

    UPDATE public.medical_requests
    SET status = v_new_status,
        version = v_new_version,
        updated_at = NOW()
    WHERE id = p_request_id;
  END IF;

  -- 5. Construct return JSON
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

-- Atomic Mark Completed function for event proof completion by Student Counsellor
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
