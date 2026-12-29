// Tab-liveness gating for the shared Supabase session.
// The Supabase session lives in localStorage (shared by every tab), but a tab
// is only "logged in" while its sessionStorage marker exists. When a tab opens
// without the marker, it asks the other open tabs whether they are alive. Only
// tabs that have finished loading a profile answer. If none answer, the tab
// signs out locally so a closed tab does not keep the session open forever.
const TAB_ALIVE_KEY = 'ciie-tab-alive';
const MFA_TOKEN_KEY = 'mfaToken';
const CHANNEL_NAME = 'ciie-portal-tabs';

export const TAB_ALIVE_SESSION_KEY = TAB_ALIVE_KEY;

let channel: BroadcastChannel | null = null;
let profileActive = false;
let activeMfaToken: string | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event) => {
        const data = event.data;
        if (!data || typeof data !== 'object') return;
        if (data.type === 'ciie-ping') {
          // Only tabs with a loaded profile answer, and hand over the MFA token.
          if (!profileActive) return;
          try {
            channel?.postMessage({
              type: 'ciie-pong',
              requestId: data.requestId,
              mfaToken: activeMfaToken || sessionStorage.getItem(MFA_TOKEN_KEY)
            });
          } catch {
            // Ignore.
          }
        }
      };
    } catch {
      channel = null;
    }
  }
  return channel;
}

export function isTabAlive(): boolean {
  try {
    return sessionStorage.getItem(TAB_ALIVE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markTabAlive(): void {
  try {
    sessionStorage.setItem(TAB_ALIVE_KEY, '1');
  } catch {
    // Storage is optional.
  }
}

export function clearTabAlive(): void {
  try {
    sessionStorage.removeItem(TAB_ALIVE_KEY);
  } catch {
    // Storage is optional.
  }
}

export function registerProfileActive(mfaToken: string | null): void {
  // Ensure the BroadcastChannel listener exists so this tab can answer pings
  // from other tabs even before any ping is sent.
  getChannel();
  profileActive = true;
  activeMfaToken = mfaToken;
  markTabAlive();
}

export function unregisterProfileActive(): void {
  getChannel();
  profileActive = false;
  activeMfaToken = null;
  clearTabAlive();
}

// Ask other open tabs whether they are alive. Resolves with the first MFA
// token received, or null when no tab answers within the timeout.
export function pingOtherTabs(timeoutMs = 400): Promise<string | null> {
  const ch = getChannel();
  if (!ch) return Promise.resolve(null);
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise<string | null>((resolve) => {
    let done = false;
    const handler = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.type !== 'ciie-pong' || data.requestId !== requestId) return;
      if (done) return;
      done = true;
      ch.removeEventListener('message', handler as EventListener);
      window.clearTimeout(timer);
      resolve(typeof data.mfaToken === 'string' ? data.mfaToken : null);
    };
    const timer = window.setTimeout(() => {
      if (done) return;
      done = true;
      ch.removeEventListener('message', handler as EventListener);
      resolve(null);
    }, timeoutMs);
    ch.addEventListener('message', handler as EventListener);
    try {
      ch.postMessage({ type: 'ciie-ping', requestId });
    } catch {
      done = true;
      ch.removeEventListener('message', handler as EventListener);
      window.clearTimeout(timer);
      resolve(null);
    }
  });
}

// Best-effort: tell other tabs to clear their profile-active state on logout.
export function broadcastSignOut(): void {
  const ch = getChannel();
  if (!ch) return;
  try {
    ch.postMessage({ type: 'ciie-signed-out' });
  } catch {
    // Ignore.
  }
}

// Create the channel eagerly in the browser so every tab is listening from
// the start and can answer pings from other tabs.
if (typeof window !== 'undefined') {
  try {
    getChannel();
  } catch {
    // Ignore.
  }
}
