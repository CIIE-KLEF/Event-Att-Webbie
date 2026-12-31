-- Rollback reported only re-activated (restored) and skipped rows. Mappings the run
-- created were deactivated but not counted, so a 100-row rollback said "restored 0".
-- Same behaviour as before, plus a 'deactivated' count for created mappings.

CREATE OR REPLACE FUNCTION public.rollback_mentor_import(p_run_id UUID, p_actor UUID)
RETURNS JSONB AS $$
DECLARE
  r RECORD;
  v_restored INT := 0;
  v_deactivated INT := 0;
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
      v_deactivated := v_deactivated + 1;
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
  RETURN jsonb_build_object('restored', v_restored, 'deactivated', v_deactivated, 'skipped', v_skipped, 'pendingRemoved', v_pending);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
