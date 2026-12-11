-- Development seed data only. NEVER run this on production.
-- Use it to try the workflow on a fresh local database.

-- Synthetic auth users (placeholder hashes; set real passwords with the admin).
INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, role, aud)
VALUES
  ('a0000000-0000-0000-0000-000000000001', 'admin@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-000000000001', 'counsellor@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-000000000002', 'laukya@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-000000000003', 'raju@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('f0000000-0000-0000-0000-000000000004', 'suresh@ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('55000000-0000-0000-0000-000000000001', 'alex@student.ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated'),
  ('55000000-0000-0000-0000-000000000002', 'sam@student.ciie.edu.in', '$2a$10$abcdefghijklmnopqrstuvwxyz012345', NOW(), 'authenticated', 'authenticated')
ON CONFLICT (id) DO NOTHING;

-- Profiles use the academic designation plus a separate counsellor flag.
INSERT INTO public.profiles (
  id, role, designation, is_counsellor, status, name, dept, email,
  must_change_password, mfa_enabled
)
VALUES
  ('a0000000-0000-0000-0000-000000000001', 'admin', NULL, FALSE, 'active', 'System Administrator', 'Administration', 'admin@ciie.edu.in', FALSE, FALSE),
  ('f0000000-0000-0000-0000-000000000001', 'faculty', 'assistant_professor', TRUE, 'active', 'Dr. Counsellor', 'Student Affairs', 'counsellor@ciie.edu.in', FALSE, FALSE),
  ('f0000000-0000-0000-0000-000000000002', 'faculty', 'associate_professor', FALSE, 'active', 'Prof. Laukya', 'Computer Science', 'laukya@ciie.edu.in', FALSE, FALSE),
  ('f0000000-0000-0000-0000-000000000003', 'faculty', 'professor', FALSE, 'active', 'Prof. Raju', 'Electronics', 'raju@ciie.edu.in', FALSE, FALSE),
  ('f0000000-0000-0000-0000-000000000004', 'faculty', 'hod', FALSE, 'active', 'Dr. Suresh', 'Basic Sciences', 'suresh@ciie.edu.in', FALSE, FALSE),
  ('55000000-0000-0000-0000-000000000001', 'student', NULL, FALSE, 'active', 'Alex Johnson', 'Computer Science', 'alex@student.ciie.edu.in', FALSE, FALSE),
  ('55000000-0000-0000-0000-000000000002', 'student', NULL, FALSE, 'active', 'Sam Smith', 'Electrical Engineering', 'sam@student.ciie.edu.in', FALSE, FALSE)
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles
SET counsellor_id = 'f0000000-0000-0000-0000-000000000001'
WHERE id IN ('55000000-0000-0000-0000-000000000001', '55000000-0000-0000-0000-000000000002');

-- Approval steps point at named faculty members.
INSERT INTO public.approval_steps (request_type, step_order, approver_key, call_sign)
VALUES
  ('event', 1, 'faculty:f0000000-0000-0000-0000-000000000001', 'Student Counsellor'),
  ('event', 2, 'faculty:f0000000-0000-0000-0000-000000000002', 'Prof. Laukya'),
  ('event', 3, 'faculty:f0000000-0000-0000-0000-000000000003', 'Prof. Raju'),
  ('medical', 1, 'faculty:f0000000-0000-0000-0000-000000000001', 'Student Counsellor'),
  ('medical', 2, 'faculty:f0000000-0000-0000-0000-000000000003', 'Prof. Raju'),
  ('medical', 3, 'faculty:f0000000-0000-0000-0000-000000000004', 'Dr. Suresh')
ON CONFLICT (request_type, approver_key) DO NOTHING;

INSERT INTO public.event_requests (id, student_id, event_name, start_date, end_date, venue, purpose, details, status, version)
VALUES (
  'e0000000-0000-0000-0000-000000000001',
  '55000000-0000-0000-0000-000000000001',
  'National AI Hackathon 2026',
  '2026-04-10',
  '2026-04-12',
  'IIT Hyderabad Tech Park',
  'Representing the college in a competitive AI hackathon.',
  'Team of four students building an open-source medical triage assistant.',
  'Pending',
  1
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.medical_requests (id, student_id, leave_start, leave_end, reason, status, version)
VALUES (
  'm0000000-0000-0000-0000-000000000001',
  '55000000-0000-0000-0000-000000000002',
  '2026-03-15',
  '2026-03-18',
  'Acute viral fever requiring bed rest and monitoring.',
  'Pending',
  1
) ON CONFLICT (id) DO NOTHING;
