-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Types
CREATE TYPE user_role AS ENUM ('student', 'faculty', 'admin');
CREATE TYPE faculty_designation AS ENUM ('student_counsellor', 'laukya', 'raju', 'suresh', 'general_faculty');
CREATE TYPE user_status AS ENUM ('active', 'deactivated');
CREATE TYPE request_status AS ENUM ('Pending', 'Partially Approved', 'Approved', 'Rejected', 'Proof Pending', 'Completed');
CREATE TYPE request_type AS ENUM ('event', 'medical');
CREATE TYPE decision_type AS ENUM ('approved', 'rejected');
CREATE TYPE document_category AS ENUM ('medical_proof', 'event_proof');

-- 1. Profiles Table (linked to auth.users)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role user_role NOT NULL DEFAULT 'student',
  faculty_designation faculty_designation DEFAULT NULL,
  status user_status NOT NULL DEFAULT 'active',
  name TEXT NOT NULL,
  dept TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Event Requests Table
CREATE TABLE public.event_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID NOT NULL REFERENCES public.profiles(id),
  event_name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  venue TEXT NOT NULL,
  purpose TEXT NOT NULL,
  details TEXT NOT NULL,
  status request_status NOT NULL DEFAULT 'Pending',
  version INT NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Medical Requests Table
CREATE TABLE public.medical_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID NOT NULL REFERENCES public.profiles(id),
  leave_start DATE NOT NULL,
  leave_end DATE NOT NULL,
  reason TEXT NOT NULL,
  status request_status NOT NULL DEFAULT 'Pending',
  version INT NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Approvals Table
CREATE TABLE public.approvals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  request_type request_type NOT NULL,
  request_id UUID NOT NULL,
  approver_id UUID NOT NULL REFERENCES public.profiles(id),
  approver_role faculty_designation NOT NULL,
  decision decision_type NOT NULL,
  comment TEXT DEFAULT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_approval_per_role UNIQUE(request_type, request_id, approver_role)
);

-- 5. Documents Table
CREATE TABLE public.documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id),
  request_type request_type NOT NULL,
  request_id UUID NOT NULL,
  category document_category NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  mime TEXT NOT NULL,
  original_filename TEXT DEFAULT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ DEFAULT NULL
);

-- 6. Audit Logs Table (Append-Only)
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before JSONB DEFAULT NULL,
  after JSONB DEFAULT NULL,
  ip_hash TEXT NOT NULL DEFAULT '00000000000000000000000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Idempotency Table (For preventing duplicate API operations within 24 hours)
CREATE TABLE public.idempotency_keys (
  key UUID PRIMARY KEY,
  actor_id UUID NOT NULL REFERENCES public.profiles(id),
  response_body JSONB NOT NULL,
  status_code INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX idx_profiles_role ON public.profiles(role);
CREATE INDEX idx_profiles_status ON public.profiles(status);
CREATE INDEX idx_event_requests_student ON public.event_requests(student_id);
CREATE INDEX idx_event_requests_status ON public.event_requests(status);
CREATE INDEX idx_event_requests_created ON public.event_requests(created_at DESC);
CREATE INDEX idx_medical_requests_student ON public.medical_requests(student_id);
CREATE INDEX idx_medical_requests_status ON public.medical_requests(status);
CREATE INDEX idx_medical_requests_created ON public.medical_requests(created_at DESC);
CREATE INDEX idx_approvals_request ON public.approvals(request_type, request_id);
CREATE INDEX idx_approvals_approver ON public.approvals(approver_id);
CREATE INDEX idx_documents_request ON public.documents(request_type, request_id);
CREATE INDEX idx_documents_owner ON public.documents(owner_id);
CREATE INDEX idx_audit_logs_actor ON public.audit_logs(actor_id);
CREATE INDEX idx_audit_logs_created ON public.audit_logs(created_at DESC);
CREATE INDEX idx_idempotency_created ON public.idempotency_keys(created_at);

-- Clean up expired idempotency keys (> 24 hours)
CREATE OR REPLACE FUNCTION clean_expired_idempotency_keys()
RETURNS void AS $$
BEGIN
  DELETE FROM public.idempotency_keys WHERE created_at < NOW() - INTERVAL '24 hours';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
