-- Synthetic Seed Data for Development and Testing
-- DO NOT USE REAL DATA OR REAL SECRETS

-- UUIDs for synthetic seed users
-- Admin: a0000000-0000-0000-0000-000000000001
-- Counsellor: f0000000-0000-0000-0000-000000000001
-- Laukya: f0000000-0000-0000-0000-000000000002
-- Raju: f0000000-0000-0000-0000-000000000003
-- Suresh: f0000000-0000-0000-0000-000000000004
-- Alex (Student): s0000000-0000-0000-0000-000000000001
-- Sam (Student): s0000000-0000-0000-0000-000000000002

-- 1. Insert auth.users (synthetic password hash for dev testing)
INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, role, aud)
VALUES
  ('a0000000-0000-0000-0000-000000000001', 'admin@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-000000000001', 'counsellor@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-000000000002', 'laukya@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-000000000003', 'raju@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-000000000004', 'suresh@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('s0000000-0000-0000-0000-000000000001', 'alex@student.ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('s0000000-0000-0000-0000-000000000002', 'sam@student.ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated')
ON CONFLICT (id) DO NOTHING;

-- 2. Insert public.profiles
INSERT INTO public.profiles (id, role, faculty_designation, status, name, dept)
VALUES
  ('a0000000-0000-0000-0000-000000000001', 'admin', NULL, 'active', 'System Administrator', 'Administration'),
  ('f0000000-0000-0000-0000-000000000001', 'faculty', 'student_counsellor', 'active', 'Dr. Counsellor', 'Student Affairs'),
  ('f0000000-0000-0000-0000-000000000002', 'faculty', 'laukya', 'active', 'Prof. Laukya', 'Computer Science'),
  ('f0000000-0000-0000-0000-000000000003', 'faculty', 'raju', 'active', 'Prof. Raju', 'Electronics'),
  ('f0000000-0000-0000-0000-000000000004', 'faculty', 'suresh', 'active', 'Dr. Suresh', 'Basic Sciences'),
  ('s0000000-0000-0000-0000-000000000001', 'student', NULL, 'active', 'Alex Johnson', 'Computer Science'),
  ('s0000000-0000-0000-0000-000000000002', 'student', NULL, 'active', 'Sam Smith', 'Electrical Engineering')
ON CONFLICT (id) DO NOTHING;

-- 3. Synthetic Event Requests
-- Request 1: Pending (Alex)
INSERT INTO public.event_requests (id, student_id, event_name, start_date, end_date, venue, purpose, details, status, version)
VALUES (
  'e0000000-0000-0000-0000-000000000001',
  's0000000-0000-0000-0000-000000000001',
  'National AI Hackathon 2026',
  '2026-04-10',
  '2026-04-12',
  'IIT Hyderabad Tech Park',
  'Representing college in competitive AI hackathon',
  'Team of 4 students building open-source medical triage assistant.',
  'Pending',
  1
) ON CONFLICT (id) DO NOTHING;

-- Request 2: Partially Approved (Alex - Counsellor approved)
INSERT INTO public.event_requests (id, student_id, event_name, start_date, end_date, venue, purpose, details, status, version)
VALUES (
  'e0000000-0000-0000-0000-000000000002',
  's0000000-0000-0000-0000-000000000001',
  'IEEE Student Conference',
  '2026-05-01',
  '2026-05-03',
  'HITEX Convention Center',
  'Paper presentation on distributed consensus',
  'Presenting peer-reviewed paper in track 2.',
  'Partially Approved',
  2
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.approvals (id, request_type, request_id, approver_id, approver_role, decision, comment)
VALUES (
  'b0000000-0000-0000-0000-000000000001',
  'event',
  'e0000000-0000-0000-0000-000000000002',
  'f0000000-0000-0000-0000-000000000001',
  'student_counsellor',
  'approved',
  'Paper acceptance verified. Recommended.'
) ON CONFLICT (request_type, request_id, approver_role) DO NOTHING;

-- 4. Synthetic Medical Requests
-- Request 1: Pending (Sam)
INSERT INTO public.medical_requests (id, student_id, leave_start, leave_end, reason, status, version)
VALUES (
  'm0000000-0000-0000-0000-000000000001',
  's0000000-0000-0000-0000-000000000002',
  '2026-03-15',
  '2026-03-18',
  'Acute viral fever requiring bed rest and monitoring.',
  'Pending',
  1
) ON CONFLICT (id) DO NOTHING;

-- Synthetic Audit Log entry
INSERT INTO public.audit_logs (actor_id, action, entity, entity_id, before, after, ip_hash)
VALUES (
  'a0000000-0000-0000-0000-000000000001',
  'SEED_INITIALIZATION',
  'system',
  '0',
  NULL,
  '{"status": "seed_complete"}'::jsonb,
  '127.0.0.1'
);
