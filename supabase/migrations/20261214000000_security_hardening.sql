-- Tighten browser privileges. The portal reads and writes through the Worker
-- with the service role, so the browser needs no write access and must never
-- read MFA secrets or private approval comments.

REVOKE ALL ON public.profiles FROM anon, authenticated;
REVOKE ALL ON public.approvals FROM anon, authenticated;
REVOKE ALL ON public.idempotency_keys FROM anon, authenticated;

-- Allow the signed-in browser to read only the safe profile columns. This keeps
-- the existing row level security policies useful without exposing secrets.
DO $$
DECLARE
  safe_columns TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
  INTO safe_columns
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'profiles'
    AND column_name NOT IN ('mfa_secret', 'mfa_recovery_codes', 'temp_password_digest');

  IF safe_columns IS NOT NULL THEN
    EXECUTE 'GRANT SELECT (' || safe_columns || ') ON public.profiles TO authenticated';
  END IF;
END $$;

-- The status helpers are internal. The Worker calls them through its own
-- functions, and the browser never needs them.
REVOKE ALL ON FUNCTION public.derive_event_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.derive_medical_status(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clean_expired_idempotency_keys() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.derive_event_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.derive_medical_status(uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.clean_expired_idempotency_keys() TO service_role;
