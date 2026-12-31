-- Retry safety for mentor imports. The browser sends one client key per import
-- attempt. If the response is lost (timeout) and the same key is sent again, the
-- Worker returns the existing run instead of starting a second one.
ALTER TABLE public.mentor_import_runs ADD COLUMN IF NOT EXISTS client_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS mentor_import_runs_client_key_uidx
  ON public.mentor_import_runs (client_key)
  WHERE client_key IS NOT NULL;
