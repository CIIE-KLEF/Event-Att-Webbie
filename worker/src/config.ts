export interface Env {
  // Supabase
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;

  // Turnstile
  TURNSTILE_SECRET_KEY?: string;

  // Notifications
  RESEND_API_KEY?: string;
  FEATURE_EMAIL_NOTIFICATIONS?: string;

  // Malware scanner
  FEATURE_MALWARE_SCANNER?: string;

  // Medical rejection config
  FEATURE_SINGLE_REJECTION_REJECTS?: string;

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
}

import type { FacultyDesignation } from '@cii/shared';

export const MEDICAL_APPROVERS: FacultyDesignation[] = ['student_counsellor', 'raju', 'suresh'];
export const EVENT_APPROVERS: FacultyDesignation[] = ['student_counsellor', 'laukya', 'raju'];
export const MAX_MEDICAL_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
export const MAX_EVENT_PROOF_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_EVENT_PROOF_MIMES = ['application/pdf', 'image/jpeg', 'image/png'];
export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const SESSION_WARNING_MS = 2 * 60 * 1000; // 2 minutes before
