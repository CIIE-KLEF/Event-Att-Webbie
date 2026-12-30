-- Rollback for migrations 20261231000000, 20261231010000 and 20261231020000.
-- Run only if the new tables are empty or their data is no longer needed.
-- If the import has been used, export mentor_import_runs / mentor_pending_mappings /
-- notification_deliveries first; dropping them deletes that history.
-- Restore of pre-existing data: pre_20261231_backup.<table> holds a copy taken before any change.

DROP TRIGGER IF EXISTS trg_activate_pending_mentor_mapping ON public.profiles;
DROP FUNCTION IF EXISTS public.rollback_mentor_import(UUID, UUID);
DROP FUNCTION IF EXISTS public.apply_mentor_import(UUID, UUID, JSONB, JSONB, JSONB);
DROP FUNCTION IF EXISTS public.activate_pending_mentor_mapping();
DROP TABLE IF EXISTS public.notification_deliveries;
DROP TABLE IF EXISTS public.mentor_pending_mappings;
DROP TABLE IF EXISTS public.mentor_import_changes;
DROP TABLE IF EXISTS public.mentor_import_runs;

-- Restore the search_path settings to their pre-migration state (none).
ALTER FUNCTION public.is_eligible_batch(text, text) RESET search_path;
ALTER FUNCTION public.validate_mentor_mapping() RESET search_path;
ALTER FUNCTION public.set_student_program_type() RESET search_path;
ALTER FUNCTION public.mark_event_completed(uuid, uuid, integer, text) RESET search_path;

-- Full-table restore from backup, only if a table was damaged (example for profiles):
-- BEGIN; TRUNCATE public.profiles; INSERT INTO public.profiles SELECT * FROM pre_20261231_backup.profiles; COMMIT;
