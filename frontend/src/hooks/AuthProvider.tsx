import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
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
  const startedAt = useRef(typeof performance !== 'undefined' ? performance.now() : Date.now());

  const finish = useCallback((next: AuthStatus, nextProfile: Profile | null) => {
    if (!mounted.current) return;
    setProfileState(nextProfile);
    setStatus(next);
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt.current;
    if (next !== 'initialising') recordAuthReady(elapsed, next);
  }, []);

  // Load the profile once per session. Concurrent calls share the same work.
  const loadProfile = useCallback(
    async (tokenOverride?: string) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setStatus('initialising');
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
          token = data.session.access_token;
        }

        const me = await request<{ profile: Profile }>('/api/auth/me', {}, token, PROFILE_TIMEOUT_MS);
        finish('authenticated', me.profile);
      } catch (err) {
        if (!mounted.current) return;
        const apiErr = err instanceof ApiRequestError ? err : null;
        // A refused or expired session is not an error screen. The login page stays usable.
        if (apiErr && (apiErr.status === 401 || apiErr.status === 403)) {
          if (apiErr.status === 401) await supabase.auth.signOut().catch(() => undefined);
          finish('unauthenticated', null);
          return;
        }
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
        finish('unauthenticated', null);
        return;
      }
      // Only an external sign-in needs a profile fetch. Token refreshes keep the profile.
      if (event === 'SIGNED_IN' && !inFlight.current) {
        loadProfile(session.access_token);
      }
    });

    return () => {
      mounted.current = false;
      listener.subscription.unsubscribe();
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
    await supabase.auth.signOut().catch(() => undefined);
    setProfileState(null);
    setStatus('unauthenticated');
    setError(null);
  }

  const setProfile = useCallback((next: Profile | null) => {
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
