import { supabase } from './supabase';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8787';

export interface ApiError {
  error: { code: string; message: string };
  status: number;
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
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || '';
}

async function refreshAndRetry<T>(path: string, options: RequestInit): Promise<T> {
  const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
  if (refreshErr || !refreshed?.session) {
    throw new ApiRequestError(401, 'REFRESH_FAILED', 'Could not refresh the session.');
  }
  return request<T>(path, options, refreshed.session.access_token);
}

export async function request<T>(path: string, options: RequestInit = {}, tokenOverride?: string): Promise<T> {
  const token = tokenOverride || (await getToken());
  const url = new URL(path.startsWith('http') ? path : `${API_BASE}${path}`);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...((options.headers as Record<string, string>) || {})
  };
  const mfaToken = sessionStorage.getItem('mfaToken');
  if (mfaToken) headers['X-MFA-Token'] = mfaToken;
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url.toString(), {
    ...options,
    headers,
    credentials: 'omit'
  });

  if (res.status === 401 && !tokenOverride) {
    return refreshAndRetry<T>(path, options);
  }

  const data = res.status === 204 ? (undefined as T) : await res.json().catch(() => null);

  if (!res.ok) {
    const errBody = data as ApiError | null;
    const code = errBody?.error?.code || 'UNKNOWN';
    if (code === 'MFA_REQUIRED') {
      sessionStorage.removeItem('mfaToken');
    }
    throw new ApiRequestError(res.status, code, errBody?.error?.message || res.statusText);
  }

  return data as T;
}

// Upload via multipart (no JSON content-type)
export async function requestUpload<T>(path: string, formData: FormData): Promise<T> {
  const token = await getToken();
  const url = `${API_BASE}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: formData
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(res.status, errBody?.error?.code || 'UPLOAD_FAILED', errBody?.error?.message || 'Upload failed');
  }

  return res.json();
}

export async function downloadDocument(docId: string): Promise<void> {
  const token = await getToken();
  const url = `${API_BASE}/api/documents/download/${docId}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });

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
