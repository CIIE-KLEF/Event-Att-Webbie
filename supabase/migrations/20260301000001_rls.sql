-- Enable RLS on all public tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medical_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

-- Helper functions for RLS
CREATE OR REPLACE FUNCTION public.get_current_role()
RETURNS user_role AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$ LANGUAGE sql STABLE SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.get_current_faculty_designation()
RETURNS faculty_designation AS $$
  SELECT faculty_designation FROM public.profiles WHERE id = auth.uid();
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- ============================================================================
-- 1. PROFILES POLICIES
-- ============================================================================
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Faculty can view all student profiles"
  ON public.profiles FOR SELECT
  USING (
    get_current_role() IN ('faculty', 'admin')
  );

CREATE POLICY "Admins can manage profiles"
  ON public.profiles FOR ALL
  USING (get_current_role() = 'admin');

-- ============================================================================
-- 2. EVENT REQUESTS POLICIES
-- ============================================================================
CREATE POLICY "Students can view own event requests"
  ON public.event_requests FOR SELECT
  USING (auth.uid() = student_id AND deleted_at IS NULL);

CREATE POLICY "Students can insert own event requests"
  ON public.event_requests FOR INSERT
  WITH CHECK (auth.uid() = student_id);

CREATE POLICY "Faculty and Admin can view all event requests"
  ON public.event_requests FOR SELECT
  USING (
    (get_current_role() IN ('faculty', 'admin')) AND deleted_at IS NULL
  );

-- Direct client updates/deletes blocked; updates handled via security definer functions or service role
CREATE POLICY "Block direct client deletes on event requests"
  ON public.event_requests FOR DELETE
  USING (false);

-- ============================================================================
-- 3. MEDICAL REQUESTS POLICIES
-- ============================================================================
CREATE POLICY "Students can view own medical requests"
  ON public.medical_requests FOR SELECT
  USING (auth.uid() = student_id AND deleted_at IS NULL);

CREATE POLICY "Students can insert own medical requests"
  ON public.medical_requests FOR INSERT
  WITH CHECK (auth.uid() = student_id);

CREATE POLICY "Medical approvers and Admin can view medical requests"
  ON public.medical_requests FOR SELECT
  USING (
    (
      get_current_role() = 'admin' OR
      (get_current_role() = 'faculty' AND get_current_faculty_designation() IN ('student_counsellor', 'raju', 'suresh'))
    ) AND deleted_at IS NULL
  );

CREATE POLICY "Block direct client deletes on medical requests"
  ON public.medical_requests FOR DELETE
  USING (false);

-- ============================================================================
-- 4. APPROVALS POLICIES
-- ============================================================================
CREATE POLICY "Users can view approvals for accessible requests"
  ON public.approvals FOR SELECT
  USING (
    get_current_role() = 'admin' OR
    (get_current_role() = 'faculty') OR
    (
      request_type = 'event' AND EXISTS (
        SELECT 1 FROM public.event_requests WHERE id = request_id AND student_id = auth.uid()
      )
    ) OR
    (
      request_type = 'medical' AND EXISTS (
        SELECT 1 FROM public.medical_requests WHERE id = request_id AND student_id = auth.uid()
      )
    )
  );

-- Direct approvals insert only allowed via Worker service role or process_request_decision function

-- ============================================================================
-- 5. DOCUMENTS POLICIES
-- ============================================================================
CREATE POLICY "Students can view own documents"
  ON public.documents FOR SELECT
  USING (auth.uid() = owner_id AND deleted_at IS NULL);

CREATE POLICY "Authorized faculty and admin view medical proof"
  ON public.documents FOR SELECT
  USING (
    category = 'medical_proof' AND deleted_at IS NULL AND (
      auth.uid() = owner_id OR
      get_current_role() = 'admin' OR
      (get_current_role() = 'faculty' AND get_current_faculty_designation() IN ('student_counsellor', 'raju', 'suresh'))
    )
  );

CREATE POLICY "Authorized faculty and admin view event proof"
  ON public.documents FOR SELECT
  USING (
    category = 'event_proof' AND deleted_at IS NULL AND (
      auth.uid() = owner_id OR
      get_current_role() = 'admin' OR
      (get_current_role() = 'faculty' AND get_current_faculty_designation() IN ('student_counsellor', 'laukya', 'raju'))
    )
  );

CREATE POLICY "Block direct client deletes on documents"
  ON public.documents FOR DELETE
  USING (false);

-- ============================================================================
-- 6. AUDIT LOGS POLICIES (Append-only Trigger + RLS)
-- ============================================================================
CREATE POLICY "Admins can view audit logs"
  ON public.audit_logs FOR SELECT
  USING (get_current_role() = 'admin');

-- Trigger to prevent UPDATE or DELETE on audit_logs
CREATE OR REPLACE FUNCTION public.prevent_audit_logs_tampering()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are append-only. UPDATE and DELETE operations are strictly forbidden.';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trg_audit_logs_append_only
BEFORE UPDATE OR DELETE ON public.audit_logs
FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_logs_tampering();
