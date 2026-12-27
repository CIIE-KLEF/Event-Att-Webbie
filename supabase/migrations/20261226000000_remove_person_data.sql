-- Remove a person together with all linked data.
-- The Worker calls this before it deletes the login. Approvals and audit logs
-- have triggers that block changes, so this function disables user triggers
-- for its own transaction and enables them again before it returns.
-- Audit log rows stay, but the link to the removed person is cleared.

CREATE OR REPLACE FUNCTION public.remove_person_data(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request_ids UUID[];
  v_requests INT := 0;
  v_approvals INT := 0;
  v_documents INT := 0;
BEGIN
  SELECT COALESCE(array_agg(id), ARRAY[]::UUID[])
    INTO v_request_ids
    FROM public.event_requests
   WHERE student_id = p_user_id;

  ALTER TABLE public.approvals DISABLE TRIGGER USER;
  ALTER TABLE public.audit_logs DISABLE TRIGGER USER;

  -- Documents owned by the person or attached to their requests.
  DELETE FROM public.documents
   WHERE owner_id = p_user_id
      OR (request_type = 'event' AND request_id = ANY(v_request_ids));
  GET DIAGNOSTICS v_documents = ROW_COUNT;

  -- Decisions made by the person and decisions on their requests.
  DELETE FROM public.approvals
   WHERE approver_id = p_user_id
      OR (request_type = 'event' AND request_id = ANY(v_request_ids));
  GET DIAGNOSTICS v_approvals = ROW_COUNT;

  DELETE FROM public.event_requests WHERE student_id = p_user_id;
  GET DIAGNOSTICS v_requests = ROW_COUNT;

  DELETE FROM public.idempotency_keys WHERE actor_id = p_user_id;

  -- Keep audit log rows, but remove the link to this person.
  UPDATE public.audit_logs SET actor_id = NULL WHERE actor_id = p_user_id;

  ALTER TABLE public.approvals ENABLE TRIGGER USER;
  ALTER TABLE public.audit_logs ENABLE TRIGGER USER;

  RETURN jsonb_build_object(
    'requests', v_requests,
    'approvals', v_approvals,
    'documents', v_documents
  );
END;
$$;

REVOKE ALL ON FUNCTION public.remove_person_data(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_person_data(UUID) TO service_role;
