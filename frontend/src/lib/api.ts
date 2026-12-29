import { supabase } from './supabase';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8787';
const DEFAULT_TIMEOUT_MS = 20_000;

/** Full URL for a public file served by the Worker (published event poster or QR image). */
export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export interface ApiError {
  error: { code?: string; message?: string; issues?: Array<{ message?: string }> };
  status: number;
}

// Server errors usually carry { error: { code, message } }. Older validation
// responses carry { error: { issues: [...] } }. Read both so the admin sees the
// real reason when an upload or save fails.
function readErrorMessage(body: unknown, fallback: string): string {
  const err = (body as ApiError | null)?.error;
  if (err?.message) return err.message;
  if (Array.isArray(err?.issues) && err.issues.length > 0) {
    const text = err.issues
      .map((issue) => issue?.message)
      .filter(Boolean)
      .join('; ');
    if (text) return text;
  }
  return fallback;
}

export class ApiRequestError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function getToken(): Promise<string> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || '';
  } catch {
    return '';
  }
}

// Every request has a time limit, so a slow network never leaves a spinner
// running forever.
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const outer = init.signal;
  const onAbort = () => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw new ApiRequestError(408, 'TIMEOUT', 'The server took too long to answer. Please try again.');
    }
    throw new ApiRequestError(0, 'NETWORK_ERROR', 'Could not reach the server. Check your connection and try again.');
  } finally {
    window.clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }
}

async function refreshAndRetry<T>(path: string, options: RequestInit, timeoutMs: number): Promise<T> {
  const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
  if (refreshErr || !refreshed?.session) {
    throw new ApiRequestError(401, 'REFRESH_FAILED', 'Your session expired. Please sign in again.');
  }
  return request<T>(path, options, refreshed.session.access_token, timeoutMs);
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
  tokenOverride?: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<T> {
  const token = tokenOverride || (await getToken());
  const url = new URL(path.startsWith('http') ? path : `${API_BASE}${path}`);

  const headers: Record<string, string> = {
    ...((options.headers as Record<string, string>) || {})
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const mfaToken = sessionStorage.getItem('mfaToken');
  if (mfaToken) headers['X-MFA-Token'] = mfaToken;
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetchWithTimeout(
    url.toString(),
    {
      ...options,
      headers,
      credentials: 'omit'
    },
    timeoutMs
  );

  // Only a request that carried a session token can refresh it. Login and
  // other auth errors must reach the screen with their real message.
  const isAuthCall =
    path.startsWith('/api/auth/login') ||
    path.startsWith('/api/auth/signup') ||
    path.startsWith('/api/auth/refresh') ||
    path.startsWith('/api/auth/reset-password') ||
    path.startsWith('/api/auth/mfa/challenge');
  if (res.status === 401 && !tokenOverride && token && !isAuthCall) {
    return refreshAndRetry<T>(path, options, timeoutMs);
  }

  const data = res.status === 204 ? (undefined as T) : await res.json().catch(() => null);

  if (!res.ok) {
    const errBody = data as ApiError | null;
    const code = errBody?.error?.code || 'UNKNOWN';
    if (code === 'MFA_REQUIRED') {
      sessionStorage.removeItem('mfaToken');
    }
    throw new ApiRequestError(res.status, code, readErrorMessage(data, res.statusText || 'The request failed.'));
  }

  return data as T;
}

// Upload via multipart (no JSON content-type)
export async function requestUpload<T>(path: string, formData: FormData): Promise<T> {
  const token = await getToken();
  const url = `${API_BASE}${path}`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData
    },
    60_000
  );

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const errBody = body as ApiError | null;
    throw new ApiRequestError(res.status, errBody?.error?.code || 'UPLOAD_FAILED', readErrorMessage(body, 'Upload failed'));
  }

  return res.json();
}

export async function downloadDocument(docId: string): Promise<void> {
  const token = await getToken();
  const url = `${API_BASE}/api/documents/download/${docId}`;
  const res = await fetchWithTimeout(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} }, 60_000);

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(res.status, errBody?.error?.code || 'DOWNLOAD_FAILED', errBody?.error?.message || 'Download failed');
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="?(.+?)"?$/.exec(disposition);
  const filename = match?.[1] || 'document';

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(objectUrl);
}

async function fetchEventFile(eventId: string, docId: string): Promise<Blob> {
  const token = await getToken();
  const url = `${API_BASE}/api/events/${eventId}/documents/${docId}`;
  const res = await fetchWithTimeout(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} }, 30_000);
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(res.status, errBody?.error?.code || 'DOWNLOAD_FAILED', errBody?.error?.message || 'Could not open the file.');
  }
  return res.blob();
}

// Fetch a private event file (poster, attachment, QR) and open it in a new tab.
export async function openEventFile(eventId: string, docId: string): Promise<void> {
  const blob = await fetchEventFile(eventId, docId);
  const objectUrl = URL.createObjectURL(blob);
  window.open(objectUrl, '_blank', 'noopener');
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

// Local object URL for an authenticated image preview (draft posters, attachments).
export async function eventFileObjectUrl(eventId: string, docId: string): Promise<string> {
  const blob = await fetchEventFile(eventId, docId);
  return URL.createObjectURL(blob);
}

// Download a private event file to disk.
export async function downloadEventFile(eventId: string, docId: string, fileName: string): Promise<void> {
  const blob = await fetchEventFile(eventId, docId);
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = fileName || 'event-file';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(objectUrl);
}
