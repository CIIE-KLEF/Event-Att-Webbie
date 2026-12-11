-- Keep the temporary faculty password so an administrator can show it again
-- until the faculty member changes it. The value is encrypted by the Worker
-- with AES-GCM; the database never holds the readable password.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS temp_password_cipher TEXT;

-- The readable temporary password must never reach the browser directly.
REVOKE SELECT (temp_password_cipher) ON public.profiles FROM anon, authenticated;
