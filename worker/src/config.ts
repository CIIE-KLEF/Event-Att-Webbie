export interface Env {
  // Supabase
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;

  // Notifications
  RESEND_API_KEY?: string;
  FEATURE_EMAIL_NOTIFICATIONS?: string;
  // Proof reminders: days after the event ends, e.g. "1,3,7". Default 1,3,7.
  PROOF_REMINDER_OFFSETS?: string;
  // SMS stays off until a provider is approved. The cap is sends per daily run.
  SMS_DAILY_CAP?: string;
  SMS_TEMPLATE_ID?: string;

  // Malware scanner
  FEATURE_MALWARE_SCANNER?: string;

  // Self signup
  ALLOWED_SELF_SIGNUP_DOMAIN?: string;
  FEATURE_STUDENT_SELF_SIGNUP?: string;

  // CORS
  CORS_ALLOWED_ORIGINS?: string;

  // Public frontend URL (used in password reset links)
  APP_URL?: string;

  // Environment
  ENVIRONMENT?: string;

  // Bindings
  R2_BUCKET?: R2Bucket;
  RATE_LIMITS: KVNamespace;
  RATE_LIMITER: DurableObjectNamespace;
}

// The live approval order is read from the approval_steps table, which an
// administrator edits in the portal.
export const MAX_UPLOAD_FILE_SIZE = 3 * 1024 * 1024; // 3 MB, strict
export const ALLOWED_EVENT_PROOF_MIMES = ['application/pdf', 'image/jpeg', 'image/png'];
export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const SESSION_WARNING_MS = 2 * 60 * 1000; // 2 minutes before
