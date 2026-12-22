-- When the "upload your proof" reminder email was last sent for an event request.
-- NULL means no reminder has gone out yet.
ALTER TABLE public.event_requests
  ADD COLUMN IF NOT EXISTS proof_reminder_sent_at TIMESTAMPTZ DEFAULT NULL;
