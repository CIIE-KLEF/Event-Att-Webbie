import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { request } from '../lib/api';
import type { Profile } from '@shared/types';
import { AuthContext, type AuthState, type LoginResult } from './useAuth';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  // While login is opening the session, the listener must not fetch again.
  const signingIn = useRef(false);

  useEffect(() => {
    let mounted = true;

    async function fetchProfile() {
      const { data } = await supabase.auth.getSession();
      if (data.session) {
        try {
          const me = await request<{ profile: Profile }>('/api/auth/me');
          if (mounted) setProfile(me.profile);
        } catch {
          if (mounted) setProfile(null);
        }
      }
      if (mounted) setLoading(false);
    }

    fetchProfile();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (signingIn.current) return;
      if (!session) {
        if (mounted) setProfile(null);
        return;
      }
      request<{ profile: Profile }>('/api/auth/me')
        .then((me) => {
          if (mounted) setProfile(me.profile);
        })
        .catch(() => {
          if (mounted) setProfile(null);
        });
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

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
        const { error } = await supabase.auth.setSession({
          access_token: result.accessToken,
          refresh_token: result.refreshToken
        });
        if (error) throw new Error('Could not open your session. Please try again.');
      }

      try {
        const me = await request<{ profile: Profile }>('/api/auth/me');
        setProfile(me.profile);
      } catch {
        setProfile(null);
      }
      return result;
    } catch (err) {
      // Do not keep a half-open session when the backend refuses the login.
      await supabase.auth.signOut().catch(() => undefined);
      sessionStorage.removeItem('mfaToken');
      sessionStorage.removeItem('mfaTicket');
      setProfile(null);
      throw err;
    } finally {
      signingIn.current = false;
    }
  }

  async function logout() {
    sessionStorage.removeItem('mfaToken');
    sessionStorage.removeItem('mfaTicket');
    await supabase.auth.signOut();
    setProfile(null);
  }

  const value = useMemo<AuthState>(
    () => ({ profile, loading, login, logout, setProfile }),
    // login and logout only read stable setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
