import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { isTabAlive, markTabAlive, clearTabAlive, registerProfileActive, unregisterProfileActive, pingOtherTabs, broadcastSignOut } from '../lib/tabSession';
import { ApiRequestError, request } from '../lib/api';
import { recordAuthReady } from '../lib/perf';
import type { Profile } from '@shared/types';
import { AuthContext, type AuthState, type AuthStatus, type LoginResult } from './useAuth';

const SESSION_CHECK_TIMEOUT_MS = 6_000;
const PROFILE_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfileState] = useState<Profile | null>(null);
  const [status, setStatus] = useState<AuthStatus>('initialising');
  const [error, setError] = useState<string | null>(null);

  const signingIn = useRef(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const profileRef = useRef<Profile | null>(null);
  const startedAt = useRef(typeof performance !== 'undefined' ? performance.now() : Date.now());

  const finish = useCallback((next: AuthStatus, nextProfile: Profile | null) => {
    if (!mounted.current) return;
    profileRef.current = nextProfile;
    setProfileState(nextProfile);
    setStatus(next);
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt.current;
    if (next !== 'initialising') recordAuthReady(elapsed, next);
  }, []);

  // Load the profile once per session. Concurrent calls share the same work.
  const loadProfile = useCallback(
    async (tokenOverride?: string, options: { silent?: boolean } = {}) => {
      if (inFlight.current) return;
      const silent = !!options.silent && !!profileRef.current;
      inFlight.current = true;
      // A background check keeps the current screen in place. Only the first
      // load and an explicit retry show the full-screen session loader.
      if (!silent) setStatus('initialising');
      setError(null);
      try {
        let token = tokenOverride || '';
        if (!token) {
          const { data, error: sessionErr } = await withTimeout(
            supabase.auth.getSession(),
            SESSION_CHECK_TIMEOUT_MS,
            'Checking your saved session took too long.'
          );
          if (sessionErr) throw sessionErr;
          if (!data.session) {
            finish('unauthenticated', null);
            return;
          }
          // Tab-liveness gating: a tab without the alive marker must ask the
          // other open tabs before it reuses the shared session.
          if (!isTabAlive()) {
            const reusedToken = await pingOtherTabs();
            if (reusedToken) {
              markTabAlive();
              try {
                sessionStorage.setItem('mfaToken', reusedToken);
              } catch {
                // Storage is optional.
              }
              registerProfileActive(reusedToken);
            } else {
              await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
              clearTabAlive();
              finish('unauthenticated', null);
              return;
            }
          }
          token = data.session.access_token;
        }

        const me = await request<{ profile: Profile }>('/api/auth/me', {}, token, PROFILE_TIMEOUT_MS);
        finish('authenticated', me.profile);
        try {
          registerProfileActive(sessionStorage.getItem('mfaToken'));
        } catch {
          markTabAlive();
        }
      } catch (err) {
        if (!mounted.current) return;
        const apiErr = err instanceof ApiRequestError ? err : null;
        // A refused or expired session is not an error screen. The login page stays usable.
        if (apiErr && (apiErr.status === 401 || apiErr.status === 403)) {
          if (apiErr.status === 401) await supabase.auth.signOut().catch(() => undefined);
          finish('unauthenticated', null);
          return;
        }
        if (silent) {
          // Keep the signed-in screen as it is when a background check fails.
          inFlight.current = false;
          return;
        }
        profileRef.current = null;
        setProfileState(null);
        setStatus('error');
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'The server did not answer. Check your connection and try again.'
        );
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt.current;
        recordAuthReady(elapsed, 'error');
      } finally {
        inFlight.current = false;
      }
    },
    [finish]
  );

  useEffect(() => {
    mounted.current = true;
    startedAt.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    loadProfile();

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (signingIn.current) return;
      if (event === 'SIGNED_OUT' || !session) {
        unregisterProfileActive();
        clearTabAlive();
        finish('unauthenticated', null);
        return;
      }
      // Supabase sends SIGNED_IN again when a hidden tab becomes visible.
      // That is the same user, so keep the screen and the loaded data in place.
      if (event !== 'SIGNED_IN') return;
      const current = profileRef.current;
      if (current && current.id === session.user.id) return;
      // A real sign-in from another tab or the start of a new session needs a profile fetch.
      if (!inFlight.current) {
        loadProfile(session.access_token, { silent: !!current });
      }
    });

    // React to a global sign-out from another tab.
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('ciie-portal-tabs');
      bc.onmessage = (event) => {
        const data = event.data;
        if (data && data.type === 'ciie-signed-out') {
          unregisterProfileActive();
          clearTabAlive();
          sessionStorage.removeItem('mfaToken');
          sessionStorage.removeItem('mfaTicket');
          finish('unauthenticated', null);
        }
      };
    } catch {
      bc = null;
    }

    return () => {
      mounted.current = false;
      listener.subscription.unsubscribe();
      if (bc) bc.close();
    };
  }, [loadProfile, finish]);

  const retry = useCallback(() => {
    startedAt.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    loadProfile();
  }, [loadProfile]);

  async function login(
    email: string,
    password: string,
    captcha: { captchaId: string; captchaAnswer: string }
  ): Promise<LoginResult> {
    signingIn.current = true;
    try {
      // One password check: the Worker verifies it and returns the session tokens.
      const result = await request<LoginResult>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, ...captcha })
      });

      sessionStorage.removeItem('mfaToken');
      sessionStorage.removeItem('mfaTicket');
      if (result.mfaToken) sessionStorage.setItem('mfaToken', result.mfaToken);
      if (result.mfaTicket) sessionStorage.setItem('mfaTicket', result.mfaTicket);

      if (result.accessToken && result.refreshToken) {
        const { error: setErr } = await supabase.auth.setSession({
          access_token: result.accessToken,
          refresh_token: result.refreshToken
        });
        if (setErr) throw new Error('Could not open your session. Please try again.');
      }

      let nextProfile: Profile | null = null;
      try {
        const me = await request<{ profile: Profile }>('/api/auth/me', {}, result.accessToken, PROFILE_TIMEOUT_MS);
        nextProfile = me.profile;
      } catch {
        throw new Error('Signed in, but your profile could not load. Please try again.');
      }
      finish('authenticated', nextProfile);
      try {
        registerProfileActive(result.mfaToken || sessionStorage.getItem('mfaToken'));
      } catch {
        markTabAlive();
      }
      return result;
    } catch (err) {
      // Do not keep a half-open session when the backend refuses the login.
      await supabase.auth.signOut().catch(() => undefined);
      sessionStorage.removeItem('mfaToken');
      sessionStorage.removeItem('mfaTicket');
      finish('unauthenticated', null);
      throw err;
    } finally {
      signingIn.current = false;
    }
  }

  async function logout() {
    sessionStorage.removeItem('mfaToken');
    sessionStorage.removeItem('mfaTicket');
    unregisterProfileActive();
    broadcastSignOut();
    await supabase.auth.signOut().catch(() => undefined);
    profileRef.current = null;
    setProfileState(null);
    setStatus('unauthenticated');
    setError(null);
  }

  const setProfile = useCallback((next: Profile | null) => {
    profileRef.current = next;
    setProfileState(next);
    if (next) setStatus('authenticated');
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      profile,
      status,
      loading: status === 'initialising',
      error,
      retry,
      login,
      logout,
      setProfile
    }),
    // login and logout only read stable setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile, status, error, retry, setProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
