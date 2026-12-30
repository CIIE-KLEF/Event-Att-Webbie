// Pure rules for post-event proof reminders. No I/O here, so every rule is testable.

export const DEFAULT_REMINDER_OFFSETS = [1, 3, 7];
export const MAX_REMINDER_ATTEMPTS = 5;
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_CAP_MS = 6 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "1,3,7" -> [1, 3, 7]. Anything out of range or unparsable falls back to the default. */
export function parseOffsets(raw: string | undefined): number[] {
  if (!raw) return [...DEFAULT_REMINDER_OFFSETS];
  const values = raw
    .split(',')
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 30);
  const unique = [...new Set(values)].sort((a, b) => a - b);
  return unique.length ? unique : [...DEFAULT_REMINDER_OFFSETS];
}

/** Today's calendar date in India time (YYYY-MM-DD). Event dates are IST calendar dates. */
export function istDate(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(ymd: string, days: number): string {
  const t = Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

export function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / DAY_MS);
}

/**
 * Reminder stage for a request: the number of days since the event ended, when that
 * matches one of the configured offsets. Null on every other day, so nothing repeats.
 */
export function reminderStage(endDate: string, today: string, offsets: number[]): number | null {
  const since = daysBetween(endDate, today);
  return offsets.includes(since) ? since : null;
}

/**
 * Indian mobile numbers: 10 digits starting 6 to 9, with an optional +91, 91 or 0 prefix.
 * Returns the E.164 form or null. Invalid numbers are never sent to.
 */
export function normalizeIndianMobile(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/[\s\-().]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.startsWith('0091')) digits = digits.slice(4);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return `+91${digits}`;
}

/** Exponential backoff for retries: 1 min, 2, 4, 8 ... capped at 6 hours. */
export function retryDelayMs(attempt: number): number {
  const exp = Math.max(0, attempt - 1);
  return Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** exp);
}

/**
 * SMS body. It must match the DLT-approved template exactly, so change it only with
 * the approved wording. The event name is shortened to keep the message short.
 */
export function reminderSmsText(eventName: string, appUrl: string): string {
  const name = eventName.replace(/\s+/g, ' ').trim();
  const short = name.length > 40 ? `${name.slice(0, 39)}…` : name;
  return `KL MDI&E: Your event ${short} has been completed. Please upload your participation proof at ${appUrl}.`;
}

/** One ledger row per request, stage and channel, so a reminder can never be enqueued twice. */
export function deliveryKey(requestId: string, studentId: string, stage: number, channel: string): string {
  return `proof:${requestId}:${studentId}:d${stage}:${channel}`;
}
