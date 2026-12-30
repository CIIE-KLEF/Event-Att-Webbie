-- Applied to production as "mentor_import_security_hardening".
-- The activation trigger function must not be callable through the REST RPC endpoint.
-- Triggers still fire: EXECUTE is checked when the trigger is created, not when it fires.
REVOKE EXECUTE ON FUNCTION public.activate_pending_mentor_mapping() FROM PUBLIC, anon, authenticated;

-- Pre-existing advisor warnings: pin search_path on the two functions that lacked it.
-- Bodies reference only public objects, so behaviour is unchanged.
ALTER FUNCTION public.set_student_program_type() SET search_path = public, pg_temp;
ALTER FUNCTION public.mark_event_completed(uuid, uuid, integer, text) SET search_path = public, pg_temp;
