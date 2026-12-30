-- Excel/CSV mentor-mapping import: run history, a per-row change log for safe
-- rollback, and pending mappings for students who have not registered yet.
-- Only the service role (the Worker) touches these tables.

CREATE TABLE IF NOT EXISTS public.mentor_import_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  file_name TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('add', 'update', 'replace')),
  replace_batches TEXT[] NOT NULL DEFAULT '{}',
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  failed_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  rolled_back_at TIMESTAMPTZ,
  rolled_back_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.mentor_import_changes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  run_id UUID NOT NULL REFERENCES public.mentor_import_runs(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('created', 'reassigned', 'removed')),
  student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  new_mapping_id UUID REFERENCES public.mentor_mappings(id) ON DELETE SET NULL,
  old_mapping_id UUID REFERENCES public.mentor_mappings(id) ON DELETE SET NULL,
  old_mentor_id UUID,
  new_mentor_id UUID,
  rolled_back BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_mentor_import_changes_run ON public.mentor_import_changes(run_id);

CREATE TABLE IF NOT EXISTS public.mentor_pending_mappings (
  registration_id TEXT PRIMARY KEY,
  mentor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  batch TEXT NOT NULL CHECK (batch IN ('Y23', 'Y24', 'Y25')),
  student_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'activated', 'cancelled')),
  run_id UUID REFERENCES public.mentor_import_runs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  activated_at TIMESTAMPTZ,
  activated_student_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_mentor_pending_mentor ON public.mentor_pending_mappings(mentor_id) WHERE status = 'pending';

ALTER TABLE public.mentor_import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mentor_import_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mentor_pending_mappings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mentor_import_runs, public.mentor_import_changes, public.mentor_pending_mappings FROM anon, authenticated;
GRANT ALL ON public.mentor_import_runs, public.mentor_import_changes, public.mentor_pending_mappings TO service_role;

-- Activates a pending mapping when the student's account gets its registration ID.
-- Failures are logged, never raised, so a profile save cannot be blocked by the mapping.
CREATE OR REPLACE FUNCTION public.activate_pending_mentor_mapping()
RETURNS TRIGGER AS $$
DECLARE
  v_reg TEXT;
  p RECORD;
BEGIN
  IF NEW.role IS DISTINCT FROM 'student' OR NEW.student_id IS NULL THEN
    RETURN NEW;
  END IF;
  v_reg := regexp_replace(upper(NEW.student_id), '\s+', '', 'g');
  SELECT * INTO p FROM public.mentor_pending_mappings
   WHERE registration_id = v_reg AND status = 'pending';
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  BEGIN
    IF NOT public.is_eligible_batch(NEW.year, NEW.student_id) THEN
      RETURN NEW;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles m WHERE m.id = p.mentor_id AND m.role = 'faculty' AND m.status = 'active') THEN
      RETURN NEW;
    END IF;
    UPDATE public.mentor_mappings
       SET active = FALSE, unassigned_at = NOW(), note = 'Replaced by pending import activation'
     WHERE student_id = NEW.id AND active AND is_primary;
    INSERT INTO public.mentor_mappings (student_id, mentor_id, is_primary, active, assigned_at, note)
    VALUES (NEW.id, p.mentor_id, TRUE, TRUE, NOW(), 'Activated from pending import');
    UPDATE public.mentor_pending_mappings
       SET status = 'activated', activated_at = NOW(), activated_student_id = NEW.id
     WHERE registration_id = v_reg;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'pending mentor mapping % not activated: %', v_reg, SQLERRM;
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_activate_pending_mentor_mapping ON public.profiles;
CREATE TRIGGER trg_activate_pending_mentor_mapping
  AFTER INSERT OR UPDATE OF student_id, role, year, status ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.activate_pending_mentor_mapping();

-- Applies a whole import in one transaction: all ends, all inserts, the change
-- log and pending rows. Any failure rolls the entire run back.
CREATE OR REPLACE FUNCTION public.apply_mentor_import(
  p_run_id UUID, p_actor UUID, p_ends JSONB, p_inserts JSONB, p_pending JSONB
) RETURNS JSONB AS $$
DECLARE
  e JSONB;
  i JSONB;
  v_new UUID;
  v_created INT := 0;
  v_reassigned INT := 0;
  v_removed INT := 0;
  v_pending INT := 0;
BEGIN
  FOR e IN SELECT * FROM jsonb_array_elements(p_ends) LOOP
    UPDATE public.mentor_mappings
       SET active = FALSE, unassigned_at = NOW(), unassigned_by = p_actor,
           note = 'Ended by mentor import ' || p_run_id
     WHERE id = (e->>'mapping_id')::uuid AND active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A mapping changed after the preview (%). Run the preview again.', e->>'mapping_id';
    END IF;
    IF e->>'action' = 'removed' THEN
      INSERT INTO public.mentor_import_changes (run_id, action, student_id, old_mapping_id, old_mentor_id)
      VALUES (p_run_id, 'removed', (e->>'student_id')::uuid, (e->>'mapping_id')::uuid, (e->>'mentor_id')::uuid);
      v_removed := v_removed + 1;
    END IF;
  END LOOP;

  FOR i IN SELECT * FROM jsonb_array_elements(p_inserts) LOOP
    INSERT INTO public.mentor_mappings (student_id, mentor_id, is_primary, active, assigned_by, assigned_at, note)
    VALUES ((i->>'student_id')::uuid, (i->>'mentor_id')::uuid, TRUE, TRUE, p_actor, NOW(),
            'Imported (run ' || p_run_id || ')')
    RETURNING id INTO v_new;
    INSERT INTO public.mentor_import_changes (run_id, action, student_id, new_mapping_id, old_mapping_id, old_mentor_id, new_mentor_id)
    VALUES (p_run_id, i->>'action', (i->>'student_id')::uuid, v_new,
            NULLIF(i->>'old_mapping_id', '')::uuid, NULLIF(i->>'old_mentor_id', '')::uuid, (i->>'mentor_id')::uuid);
    IF i->>'action' = 'created' THEN v_created := v_created + 1; ELSE v_reassigned := v_reassigned + 1; END IF;
  END LOOP;

  FOR e IN SELECT * FROM jsonb_array_elements(p_pending) LOOP
    INSERT INTO public.mentor_pending_mappings (registration_id, mentor_id, batch, student_name, status, run_id, created_at, activated_at, activated_student_id)
    VALUES (e->>'registration_id', (e->>'mentor_id')::uuid, e->>'batch', NULLIF(e->>'student_name', ''), 'pending', p_run_id, NOW(), NULL, NULL)
    ON CONFLICT (registration_id) DO UPDATE
      SET mentor_id = EXCLUDED.mentor_id, batch = EXCLUDED.batch, student_name = EXCLUDED.student_name,
          status = 'pending', run_id = EXCLUDED.run_id, created_at = NOW(), activated_at = NULL, activated_student_id = NULL;
    v_pending := v_pending + 1;
  END LOOP;

  RETURN jsonb_build_object('created', v_created, 'reassigned', v_reassigned, 'removed', v_removed, 'pending', v_pending);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Undoes one run. Only changes still in place are reverted; a mapping that was
-- edited after the run is skipped and reported, never overwritten.
CREATE OR REPLACE FUNCTION public.rollback_mentor_import(p_run_id UUID, p_actor UUID)
RETURNS JSONB AS $$
DECLARE
  r RECORD;
  v_restored INT := 0;
  v_skipped INT := 0;
  v_pending INT := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.mentor_import_runs WHERE id = p_run_id AND rolled_back_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This import was already rolled back.';
  END IF;

  FOR r IN SELECT * FROM public.mentor_import_changes WHERE run_id = p_run_id AND NOT rolled_back ORDER BY id DESC LOOP
    IF r.action IN ('created', 'reassigned') THEN
      IF r.new_mapping_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.mentor_mappings
         WHERE id = r.new_mapping_id AND active AND mentor_id = r.new_mentor_id
      ) THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;
      UPDATE public.mentor_mappings
         SET active = FALSE, unassigned_at = NOW(), unassigned_by = p_actor,
             note = 'Rolled back mentor import ' || p_run_id
       WHERE id = r.new_mapping_id;
    END IF;
    IF r.action IN ('reassigned', 'removed') AND r.old_mapping_id IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM public.mentor_mappings WHERE student_id = r.student_id AND active AND is_primary) THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;
      UPDATE public.mentor_mappings
         SET active = TRUE, unassigned_at = NULL, unassigned_by = NULL,
             note = 'Restored by rollback of mentor import ' || p_run_id
       WHERE id = r.old_mapping_id;
      v_restored := v_restored + 1;
    END IF;
    UPDATE public.mentor_import_changes SET rolled_back = TRUE WHERE id = r.id;
  END LOOP;

  WITH gone AS (
    DELETE FROM public.mentor_pending_mappings WHERE run_id = p_run_id AND status = 'pending' RETURNING 1
  ) SELECT COUNT(*) INTO v_pending FROM gone;

  UPDATE public.mentor_import_runs SET rolled_back_at = NOW(), rolled_back_by = p_actor WHERE id = p_run_id;
  RETURN jsonb_build_object('restored', v_restored, 'skipped', v_skipped, 'pendingRemoved', v_pending);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.apply_mentor_import(UUID, UUID, JSONB, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rollback_mentor_import(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_mentor_import(UUID, UUID, JSONB, JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.rollback_mentor_import(UUID, UUID) TO service_role;

-- Hardening (pre-existing advisor warning): fixed search_path for functions this feature relies on.
ALTER FUNCTION public.is_eligible_batch(text, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.validate_mentor_mapping() SET search_path = public, pg_temp;
