-- Designations: predefined ones plus any custom text the admin or a faculty member enters.
-- normalized makes "Assistant Professor", "assistant_professor" and "  ASSISTANT  professor " one entry.
CREATE TABLE IF NOT EXISTS public.designations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  label TEXT NOT NULL CHECK (char_length(label) BETWEEN 2 AND 80),
  normalized TEXT GENERATED ALWAYS AS (
    lower(regexp_replace(replace(trim(label), '_', ' '), '\s+', ' ', 'g'))
  ) STORED UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.designations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Signed-in users read designations" ON public.designations;
CREATE POLICY "Signed-in users read designations"
  ON public.designations FOR SELECT TO authenticated
  USING (true);

INSERT INTO public.designations (label) VALUES
  ('professor'), ('hod'), ('assistant_professor'), ('deputy_hod'), ('associate_professor')
ON CONFLICT DO NOTHING;
