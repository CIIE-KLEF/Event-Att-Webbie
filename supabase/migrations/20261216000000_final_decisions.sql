-- Final decisions are permanent.
-- 1. A request already Approved, Rejected, Proof Pending or Completed takes no more decisions.
-- 2. An approver's recorded decision cannot be changed or removed (enforced by trigger, so direct DB edits fail too).
-- 3. Each approval keeps the approver and the time it was recorded.

CREATE OR REPLACE FUNCTION public.block_approval_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'DECISION_FINAL: a recorded decision cannot be changed or removed' USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS approvals_no_update_delete ON public.approvals;
CREATE TRIGGER approvals_no_update_delete
  BEFORE UPDATE OR DELETE ON public.approvals
  FOR EACH ROW EXECUTE FUNCTION public.block_approval_changes();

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
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current_version INT;
  v_new_version INT;
  v_current_status request_status;
  v_new_status request_status;
  v_result JSONB;
  v_role faculty_designation;
  v_rows INT;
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

  -- The request has already reached a final outcome.
  IF v_current_status IN ('Approved', 'Rejected', 'Proof Pending', 'Completed') THEN
    RAISE EXCEPTION 'DECISION_FINAL: this request is already % and cannot be decided again', v_current_status
      USING ERRCODE = 'P0001';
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

  -- Insert only. An existing decision by this approver is never overwritten.
  INSERT INTO public.approvals (
    request_type, request_id, approver_id, approver_role, approver_key,
    decision, comment, public_response, decided_at
  )
  VALUES (
    p_request_type, p_request_id, p_approver_id, v_role, p_approver_key,
    p_decision, p_comment, p_public_response, NOW()
  )
  ON CONFLICT (request_type, request_id, approver_key) DO NOTHING;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'DECISION_FINAL: you have already recorded a decision on this request'
      USING ERRCODE = 'P0001';
  END IF;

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
$$;

REVOKE ALL ON FUNCTION public.process_request_decision(request_type, uuid, uuid, text, decision_type, text, int, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_request_decision(request_type, uuid, uuid, text, decision_type, text, int, boolean, text) TO service_role;
