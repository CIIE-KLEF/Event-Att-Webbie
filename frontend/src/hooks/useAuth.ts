import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { request } from '../lib/api';
import type { Profile } from '@shared/types';

export interface AuthUser {
  id: string;
  email: string;
}

export interface LoginResult {
  onboardingRequired?: 'password' | 'mfa';
  mfaRequired?: boolean;
  mfaTicket?: string;
  mfaToken?: string;
}

export function useAuth() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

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

  async function login(email: string, password: string, turnstileToken?: string): Promise<LoginResult> {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });
    if (error || !data.session) {
      throw new Error(error?.message || 'Login failed');
    }

    // The Worker runs the onboarding and MFA gate and issues the MFA token.
    let result: LoginResult;
    try {
      result = await request<LoginResult>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, turnstileToken })
      });
    } catch (err) {
      // Do not keep a half-open session when the backend refuses the login
      // (expired temporary password, deactivated account).
      await supabase.auth.signOut().catch(() => undefined);
      sessionStorage.removeItem('mfaToken');
      sessionStorage.removeItem('mfaTicket');
      setProfile(null);
      throw err;
    }

    sessionStorage.removeItem('mfaToken');
    sessionStorage.removeItem('mfaTicket');
    if (result.mfaToken) sessionStorage.setItem('mfaToken', result.mfaToken);
    if (result.mfaTicket) sessionStorage.setItem('mfaTicket', result.mfaTicket);

    try {
      const me = await request<{ profile: Profile }>('/api/auth/me');
      setProfile(me.profile);
    } catch {
      setProfile(null);
    }

    return result;
  }

  async function logout() {
    sessionStorage.removeItem('mfaToken');
    sessionStorage.removeItem('mfaTicket');
    await supabase.auth.signOut();
    setProfile(null);
  }

  return { profile, loading, login, logout };
}
