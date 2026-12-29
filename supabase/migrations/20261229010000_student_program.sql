-- Student program type: Regular vs PBL.
-- Backfill: Y23 and Y24 students become Regular; Y25 students become PBL.
-- Future students get a default from their year via trigger.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS program_type TEXT;

-- Backfill existing students.
UPDATE public.profiles
SET program_type = CASE
  WHEN UPPER(BTRIM(COALESCE(year, ''))) = 'Y25' THEN 'PBL'
  ELSE 'Regular'
END
WHERE role = 'student' AND (program_type IS NULL OR BTRIM(program_type) = '');

-- Guard the allowed values.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_program_type_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_program_type_check
      CHECK (program_type IS NULL OR program_type IN ('Regular', 'PBL'));
  END IF;
END $$;

-- Default for new rows: derive from year when not given.
CREATE OR REPLACE FUNCTION public.set_student_program_type()
RETURNS trigger AS $$
BEGIN
  IF NEW.role = 'student' THEN
    IF NEW.program_type IS NULL OR BTRIM(NEW.program_type) = '' THEN
      IF UPPER(BTRIM(COALESCE(NEW.year, ''))) = 'Y25' THEN
        NEW.program_type := 'PBL';
      ELSE
        NEW.program_type := 'Regular';
      END IF;
    END IF;
  ELSE
    -- Non-students do not carry a program type.
    NEW.program_type := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_student_program_type ON public.profiles;
CREATE TRIGGER trg_set_student_program_type
  BEFORE INSERT OR UPDATE OF year, program_type, role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_student_program_type();

-- Make sure existing non-students have no program type.
UPDATE public.profiles SET program_type = NULL WHERE role <> 'student';
