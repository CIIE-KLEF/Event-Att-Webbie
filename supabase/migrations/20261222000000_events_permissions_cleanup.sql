-- Events management, faculty permissions, event audit log, and full removal of
-- the Medical Leaves module. The existing event permission workflow is kept.

-- ---------------------------------------------------------------------------
-- 1. Events
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  slug TEXT NOT NULL UNIQUE,
  organisation TEXT NOT NULL,
  category TEXT NOT NULL,
  short_description TEXT,
  description TEXT NOT NULL,
  eligibility TEXT,
  location TEXT,
  event_mode TEXT CHECK (event_mode IS NULL OR event_mode IN ('online', 'offline', 'hybrid')),
  application_deadline TIMESTAMPTZ,
  timezone TEXT,
  registration_url TEXT,
  official_website TEXT,
  benefits TEXT,
  important_dates TEXT,
  required_documents TEXT,
  contact_info TEXT,
  qr_code_path TEXT,
  poster_path TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_events_status ON public.events(status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_events_category ON public.events(category);
CREATE INDEX IF NOT EXISTS idx_events_deadline ON public.events(application_deadline);
CREATE INDEX IF NOT EXISTS idx_events_created_at ON public.events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_mode ON public.events(event_mode);

CREATE TABLE IF NOT EXISTS public.event_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK (file_size >= 0),
  kind TEXT NOT NULL DEFAULT 'attachment' CHECK (kind IN ('poster', 'attachment', 'qr')),
  uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_event_documents_event ON public.event_documents(event_id);

CREATE TABLE IF NOT EXISTS public.faculty_permissions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  faculty_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL CHECK (permission_key IN (
    'events.view', 'events.create', 'events.edit', 'events.delete', 'events.publish',
    'events.archive', 'events.manage_documents', 'events.manage_qr',
    'faculty.permissions.manage', 'admin.accounts.manage'
  )),
  granted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_faculty_permissions_user ON public.faculty_permissions(faculty_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_faculty_permission
  ON public.faculty_permissions(faculty_user_id, permission_key)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.event_audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  previous_values JSONB,
  new_values JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_event_audit_event ON public.event_audit_logs(event_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Row level security and browser grants
-- Students can read only published events. All writes go through the Worker
-- with the service role, so the browser gets read access on events only.
-- ---------------------------------------------------------------------------
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faculty_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Published events are readable" ON public.events;
CREATE POLICY "Published events are readable"
  ON public.events FOR SELECT TO authenticated
  USING (status = 'published' AND deleted_at IS NULL);

REVOKE ALL ON public.events, public.event_documents, public.faculty_permissions, public.event_audit_logs FROM anon, authenticated;
GRANT SELECT ON public.events TO authenticated;
GRANT ALL ON public.events, public.event_documents, public.faculty_permissions, public.event_audit_logs TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Event-only approval function (the medical branch is removed)
-- ---------------------------------------------------------------------------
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
  IF p_request_type <> 'event' THEN
    RAISE EXCEPTION 'INVALID_REQUEST_TYPE' USING ERRCODE = 'P0001';
  END IF;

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

  v_new_status := public.derive_event_status(p_request_id);
  v_new_version := v_current_version + 1;

  UPDATE public.event_requests
  SET status = v_new_status, version = v_new_version, updated_at = NOW()
  WHERE id = p_request_id;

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

-- ---------------------------------------------------------------------------
-- 4. Remove the Medical Leaves module from the database (safe: no medical rows)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authorized faculty and admin view medical proof" ON public.documents;
DROP POLICY IF EXISTS "Students can upload medical proof" ON public.documents;
DROP POLICY IF EXISTS "Students can view own medical proof" ON public.documents;
DROP POLICY IF EXISTS "Medical approvers and Admin can view medical requests" ON public.medical_requests;

ALTER TABLE public.approvals DISABLE TRIGGER approvals_no_update_delete;
DELETE FROM public.approvals WHERE request_type = 'medical';
ALTER TABLE public.approvals ENABLE TRIGGER approvals_no_update_delete;
DELETE FROM public.documents WHERE category = 'medical_proof';
DELETE FROM public.approval_steps WHERE request_type = 'medical';

DROP TABLE IF EXISTS public.medical_requests CASCADE;
DROP FUNCTION IF EXISTS public.derive_medical_status(uuid, boolean);

-- ---------------------------------------------------------------------------
-- 5. Initial events, saved as drafts from the supplied poster PDF and the
--    official Google Summer of Code 2027 announcement. Safe to re-run.
-- ---------------------------------------------------------------------------
INSERT INTO public.events
  (title, slug, organisation, category, short_description, description, eligibility, location, event_mode,
   application_deadline, timezone, registration_url, official_website, benefits, important_dates, status)
VALUES
(
  'AIC-BAMU AIM Seed Fund 2026',
  'aic-bamu-aim-seed-fund-2026',
  'AIC-BAMU Foundation - Atal Innovation Mission (NITI Aayog)',
  'National Incubator',
  'Non-dilutive seed funding and incubation for early-stage innovators and student startups.',
  'AIC-BAMU AIM Seed Fund 2026 is offered by AIC-BAMU Foundation under the Atal Innovation Mission (NITI Aayog). It provides non-dilutive seed funding and incubation. The focus is sector-agnostic and open to innovative technology and scalable commercial ventures. Apply by scanning the QR code on the poster or through the official AIC-BAMU notification portal.',
  'Early-stage innovators, students and startups from ideation to early product development across India.',
  'Dr. Babasaheb Ambedkar Marathwada University (BAMU), Aurangabad, Maharashtra',
  'offline',
  '2026-12-04T23:59:00+05:30',
  'Asia/Kolkata',
  'https://www.aicbamu.com/notificationdet?noti=Mjc=',
  'https://www.aicbamu.com/notificationdet?noti=Mjc=',
  'Prototype validation funding without equity dilution, expert mentorship, and incubation facilities. Host institution: Dr. Babasaheb Ambedkar Marathwada University (BAMU), Aurangabad, Maharashtra.',
  'Application deadline: 4 December 2026, 11:59 PM IST.',
  'draft'
),
(
  'RKVY-RAFTAAR Saranya Cohort 13',
  'rkvy-raftaar-saranya-cohort-13',
  'NEATEHUB - Assam Agricultural University & NITI Aayog',
  'National Incubator',
  'Grant-in-aid funding of up to 25 Lakh for agri-tech startups and student entrepreneurs.',
  'RKVY-RAFTAAR Saranya Cohort 13 is run by NEATEHUB at Assam Agricultural University with NITI Aayog support. It offers grant-in-aid funding of up to 25 Lakh. Focus sectors are agriculture, food processing, agri-supply chain, and rural livelihood innovations. Apply through NEATEHUB for RKVY-RAFTAAR Cohort 13.',
  'Agri-tech and allied sector startups, innovators, and student entrepreneurs.',
  'NEATEHUB, Jorhat, Assam',
  'offline',
  '2026-11-30T23:59:00+05:30',
  'Asia/Kolkata',
  'https://neatehub.org/programs/aic',
  'https://neatehub.org/programs/aic',
  'Non-repayable grant-in-aid up to 25 Lakh, structured incubation, and mentorship. Host institution: North East Agriculture Technology Entrepreneurs Hub (NEATEHUB), Jorhat, Assam.',
  'Application deadline: 30 November 2026.',
  'draft'
),
(
  'STBI Growth Fund Grant-in-Aid 2026',
  'stbi-growth-fund-grant-in-aid-2026',
  'Savli Technology & Business Incubator - DST, Govt. of Gujarat',
  'National Incubator',
  'Non-repayable grant up to 30 Lakh for early-stage science and technology startups in Gujarat.',
  'STBI Growth Fund Grant-in-Aid 2026 is offered by Savli Technology & Business Incubator with support from the Department of Science & Technology, Government of Gujarat. It provides milestone-based non-repayable grant up to 30 Lakh for technology validation and IP creation. Focus areas are DeepTech, science and technology-driven ventures bridging the Valley of Death.',
  'Early-stage science and technology startups incorporated in Gujarat (PoC and prototype stage).',
  'Gujarat',
  'offline',
  '2026-11-24T17:00:00+05:30',
  'Asia/Kolkata',
  'https://www.startupgrantsindia.com/stbi-growth-fund-grant-in-aid',
  'https://www.startupgrantsindia.com/stbi-growth-fund-grant-in-aid',
  'Milestone-based non-repayable grant up to 30 Lakh for technology validation and IP creation. Supported by the Department of Science & Technology, Government of Gujarat.',
  'Application deadline: 24 November 2026, 5:00 PM IST.',
  'draft'
),
(
  'NSRCEL Healthcare Incubation Program',
  'nsrcel-healthcare-incubation-program',
  'NSRCEL (IIM Bangalore) - DailyRounds',
  'National Incubator',
  'Grants up to 1 Crore and a 5-month hybrid incubation program for healthcare startups.',
  'The NSRCEL Healthcare Incubation Program is run by NSRCEL at IIM Bangalore with DailyRounds. It offers grants up to 1 Crore for select startups, lab suites, hospital network and investor connects. The program is a 5-month hybrid format with zero program fee: 6-8 hours per week online plus Kick-Off and End Reviews at IIM Bangalore. Focus sectors are HealthTech, MedTech, BioTech, Digital Health, Public Health and Elderly Care.',
  'Healthcare startups across India at prototype, MVP, or early-revenue stage; solo founders welcome.',
  'IIM Bangalore (hybrid)',
  'hybrid',
  NULL,
  NULL,
  'https://nsrcel.accubate.app/ext/form/3384/1/apply',
  'https://nsrcel.accubate.app/ext/form/3384/1/apply',
  'Grants up to 1 Crore for select startups, lab suites, hospital network and investor connects. Zero program fee. 5-month hybrid program (6-8 hrs/week online + Kick-Off and End Reviews at IIM Bangalore).',
  'Applications open now.',
  'draft'
),
(
  'Villgro Social Enterprise Incubation',
  'villgro-social-enterprise-incubation',
  'Villgro Innovations Foundation (Including TVARAN 3.0)',
  'National Incubator',
  'Seed funding, incubation and market access for early-stage social enterprises.',
  'Villgro Social Enterprise Incubation is offered by Villgro Innovations Foundation and includes TVARAN 3.0. It provides seed financing, market access partnerships, channel development, and 1-on-1 mentoring. Active tracks include TVARAN 3.0 (T-MAP), MAP-Health, The Water Lab, and RAIIn. Focus sectors are Climate Action, Climate-Smart Agriculture, Healthcare, and Inclusive Livelihoods.',
  'Early-stage social enterprises building high-impact, scalable solutions for underserved communities.',
  'India',
  NULL,
  NULL,
  NULL,
  'https://villgro.org/programs/',
  'https://villgro.org/programs/',
  'Seed financing, market access partnerships, channel development, and 1-on-1 mentoring.',
  'Applications open for 2026 cohorts.',
  'draft'
),
(
  'Y Combinator - Winter 2027 Batch',
  'y-combinator-winter-2027-batch',
  'Y Combinator (San Francisco, California)',
  'Global Accelerator & Seed Fund',
  'Seed investment and $12M+ in partner credits for early-stage startups and student founders.',
  'Y Combinator Winter 2027 Batch is run by Y Combinator in San Francisco, California. It provides seed investment plus $12M+ in cloud and AI partner credits, immediate investment upon acceptance, and a dedicated YC Partner. Video interviews are held in November-December 2026. The batch runs January-March 2027 in person in San Francisco, ending with Investor Demo Day. Early Decision applications are also open for Spring, Summer, and Fall 2027 batches.',
  'Global early-stage startups and student founders; video interviews held in November-December 2026.',
  'San Francisco, California, USA',
  'offline',
  NULL,
  NULL,
  'https://www.ycombinator.com/apply',
  'https://www.ycombinator.com/apply',
  'Seed investment plus $12M+ in cloud/AI credits, immediate investment upon acceptance, and a dedicated YC Partner.',
  'Winter 2027 batch: January-March 2027, in person in San Francisco, ending with Investor Demo Day. Accepting late applications for W27 and 2027 Early Decision. Early Decision applications are also open for Spring, Summer, and Fall 2027 batches.',
  'draft'
),
(
  'SusHi Tech Challenge 2027',
  'sushi-tech-challenge-2027',
  'Tokyo Metropolitan Government - SusHi Tech Tokyo',
  'Global Pitch Contest',
  'Global startup pitch contest with a JPY 10 Million grand prize and a live final in Tokyo.',
  'SusHi Tech Challenge 2027 is organised by the Tokyo Metropolitan Government as part of SusHi Tech Tokyo. It is open to global and India-based startups. Finalists pitch live at Tokyo Big Sight on May 20-21, 2027. The focus is sustainable high-tech urban solutions and globally scalable innovations. Application requires an online submission with a startup pitch deck.',
  'Open to global and India-based startups. Finalists pitch live at Tokyo Big Sight (May 20-21, 2027).',
  'Tokyo, Japan',
  'offline',
  '2026-12-18T17:00:00+09:00',
  'Asia/Tokyo',
  'https://sushitech-startup.metro.tokyo.lg.jp/en/recruiting-pitch/',
  'https://sushitech-startup.metro.tokyo.lg.jp/en/recruiting-pitch/',
  'JPY 10 Million (about 63 Lakh) grand prize; JPY 300,000 exhibition booth fee waived for 20 semifinalists.',
  'Application deadline: 18 December 2026, 5:00 PM JST (about 1:30 PM IST). Finalists pitch live at Tokyo Big Sight on May 20-21, 2027.',
  'draft'
),
(
  'Campus Fund - Pre-Seed Investment',
  'campus-fund-pre-seed-investment',
  'Campus Fund (SEBI-Registered Category II VC)',
  'Venture Capital',
  'Always-open pre-seed equity funding for student founders across India.',
  'Campus Fund is a SEBI-Registered Category II VC that offers always-open pre-seed equity funding for student founders. Focus sectors are sector-agnostic: AI, SaaS, FinTech, DeepTech, SpaceTech, Healthcare, Consumer and Mobility. Solo founders and student teams can both pitch directly. Rolling applications with no deadline and no application fee.',
  'Current students, dropouts, or recent graduates across any college or city in India (25%+ student equity).',
  'India',
  NULL,
  NULL,
  NULL,
  'https://yourcampusfund.com/',
  'https://yourcampusfund.com/',
  'Pre-seed capital on student-friendly terms, mentorship, and a nationwide founder community.',
  'Rolling applications - no deadline and no application fee.',
  'draft'
),
(
  'gradCapital - Student Venture Fund',
  'gradcapital-student-venture-fund',
  'gradCapital (India)',
  'Venture Capital',
  'Funding tiers for students: $300k full-time, $60k while studying, and $1k-$5k micro-grants.',
  'gradCapital Student Venture Fund offers funding tiers for students: $300k investment for students building full-time startups, $60k investment for students attending college classes on the side, and $1k-$5k no-strings-attached grants to experiment with any bold idea. Applications are open (rolling).',
  'College students with technical projects, prototypes, or early companies.',
  'India',
  NULL,
  NULL,
  NULL,
  'https://www.gradcapital.in/',
  'https://www.gradcapital.in/',
  '$300k investment for full-time student founders; $60k investment while studying; $1k-$5k no-strings-attached micro-grants.',
  'Applications open (rolling).',
  'draft'
),
(
  'Dorm Room Fund',
  'dorm-room-fund',
  'Dorm Room Fund (Student-Run Venture Capital)',
  'Venture Capital',
  'First-check venture capital and a network of advisors for student founders.',
  'Dorm Room Fund is a student-run venture capital fund that gives first checks to student founders. It offers first-check venture capital plus access to 116+ advisors from Sequoia, a16z, and top startups. Dorm Room Fund has backed 339+ student-founded companies, including Cursor, Shield AI, Dandy, and Commure. Focus is sector-agnostic: AI, developer tools, enterprise, healthcare, hardware and consumer.',
  'Founders still in school (undergrad, grad, PhD) or just out - even at pre-idea or early stage.',
  NULL,
  NULL,
  NULL,
  NULL,
  'https://www.dormroomfund.com/',
  'https://www.dormroomfund.com/',
  'First-check venture capital plus access to 116+ advisors from Sequoia, a16z, and top startups.',
  'Applications open (rolling).',
  'draft'
),
(
  'Antler - Global & India Residency',
  'antler-global-india-residency',
  'Antler (Bangalore & 25+ Global Cities)',
  'Global Accelerator & Seed Fund',
  'Residency, co-founder matching and pre-seed investment for aspiring founders and early teams.',
  'Antler runs a global and India residency program from Bangalore and 25+ global cities. It provides co-founder matching, a residency program, pre-seed investment, and Antler Elevate scale capital. Locations include India (Bangalore), Singapore, US, UK, Continental Europe, Australia, Japan and the Middle East. Founders can submit a profile or an optional pitch deck directly online.',
  'Aspiring founders (even without a co-founder or idea yet) and early-stage teams.',
  'Bangalore, India and 25+ global cities (Singapore, US, UK, Continental Europe, Australia, Japan, Middle East)',
  'offline',
  NULL,
  NULL,
  'https://www.antler.co/pitch',
  'https://www.antler.co/pitch',
  'Co-founder matching, residency program, pre-seed investment, and Antler Elevate scale capital.',
  'Applications open (rolling cohorts).',
  'draft'
),
(
  'IAN Group - Submit Your Plan',
  'ian-group-submit-your-plan',
  'Indian Angel Network (IAN Angel Fund, Alpha Fund & BioAngels)',
  'Angel Investor Network',
  'Rolling pitch submission for early-stage Indian startups seeking angel or early VC funding.',
  'Indian Angel Network (IAN Group) accepts rolling pitch submissions from early-stage Indian startups seeking angel or seed/early VC capital. Investment vehicles include IAN Angel Fund, IAN Fund I, IAN Alpha Fund, and BioAngels (biotech and health). Focus sectors are sector-agnostic technology, deep-tech, consumer, healthcare, and sustainability.',
  'Early-stage Indian startups seeking angel or seed/early VC capital.',
  'India',
  NULL,
  NULL,
  NULL,
  'https://iangroup.vc/submit-plan/',
  'https://iangroup.vc/submit-plan/',
  'Capital from experienced angel investors, strategic mentoring, and global market access. Access to IAN Angel Fund, IAN Fund I, IAN Alpha Fund, and BioAngels (biotech/health).',
  'Rolling pitch submission - open.',
  'draft'
),
(
  'Google Summer of Code 2027',
  'google-summer-of-code-2027',
  'Google Open Source - Google Summer of Code',
  'Open Source Programme',
  'A global open source contributor programme with dedicated mentors, starting in May 2027.',
  'Google Summer of Code (GSoC) 2027 is the 23rd edition of the programme. GSoC offers new contributors the opportunity to join the global open source community and build real-world software with dedicated mentors. Contributors work for over three months starting in May. Read the official GSoC website, Program Rules, FAQ and Contributor Guide before applying.',
  'Open to contributors new to open source development. Read the official Program Rules and FAQ on the GSoC website for the full eligibility requirements.',
  'Online',
  'online',
  '2027-03-30T18:00:00+00:00',
  'UTC',
  'https://g.co/gsoc',
  'https://g.co/gsoc',
  'Work for over three months starting in May with dedicated mentors and contribute real-world open source software with a global community. Check the official GSoC site for details on participating organisations and programme support.',
  'Contributor application period: March 15-30, 2027, at 18:00 UTC. The programme runs for over three months starting in May. Mentoring organisation application period: January 18-February 2, 2027. Check the official GSoC timeline for updates.',
  'draft'
)
ON CONFLICT (slug) DO NOTHING;
