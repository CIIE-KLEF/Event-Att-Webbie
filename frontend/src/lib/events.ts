import type { PortalEvent } from '@shared/types';

export type DeadlineState = 'rolling' | 'open' | 'closing_soon' | 'closed';

const DAY_MS = 24 * 60 * 60 * 1000;
const CLOSING_SOON_MS = 7 * DAY_MS;

export function deadlineState(event: Pick<PortalEvent, 'application_deadline'>): DeadlineState {
  if (!event.application_deadline) return 'rolling';
  const time = new Date(event.application_deadline).getTime();
  if (Number.isNaN(time)) return 'rolling';
  const now = Date.now();
  if (time < now) return 'closed';
  if (time - now <= CLOSING_SOON_MS) return 'closing_soon';
  return 'open';
}

export const DEADLINE_LABELS: Record<DeadlineState, string> = {
  rolling: 'Rolling / no deadline listed',
  open: 'Applications open',
  closing_soon: 'Closing soon',
  closed: 'Closed'
};

export const DEADLINE_TONE: Record<DeadlineState, 'success' | 'warning' | 'destructive' | 'default'> = {
  rolling: 'default',
  open: 'success',
  closing_soon: 'warning',
  closed: 'destructive'
};

export function formatInTimezone(value: string | null | undefined, timeZone?: string | null): string {
  if (!value) return 'Deadline not announced';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Deadline not announced';
  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  };
  try {
    return new Intl.DateTimeFormat('en-IN', { ...options, timeZone: timeZone || undefined }).format(date);
  } catch {
    try {
      return new Intl.DateTimeFormat('en-IN', options).format(date);
    } catch {
      return date.toISOString().slice(0, 16).replace('T', ' ');
    }
  }
}

export function deadlineText(event: Pick<PortalEvent, 'application_deadline' | 'timezone'>): string {
  if (!event.application_deadline) return 'Deadline not announced';
  const zone = event.timezone ? ` ${event.timezone}` : '';
  return `${formatInTimezone(event.application_deadline, event.timezone)}${zone}`;
}

export function shortDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

/** Convert an ISO timestamp to the value for <input type="datetime-local">. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Convert a datetime-local value to an ISO timestamp with the browser's offset. */
export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function eventPosterUrl(eventId: string): string {
  const base = import.meta.env.VITE_API_URL || 'http://localhost:8787';
  return `${base}/api/public/events/${eventId}/image/poster`;
}

export function eventQrUrl(eventId: string): string {
  const base = import.meta.env.VITE_API_URL || 'http://localhost:8787';
  return `${base}/api/public/events/${eventId}/image/qr`;
}

export const EVENT_STATUS_TONE: Record<string, 'success' | 'warning' | 'default'> = {
  published: 'success',
  draft: 'warning',
  archived: 'default'
};

export const MODE_LABELS: Record<string, string> = {
  online: 'Online',
  offline: 'Offline / in person',
  hybrid: 'Hybrid'
};
