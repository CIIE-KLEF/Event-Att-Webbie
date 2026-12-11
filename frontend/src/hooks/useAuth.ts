import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { request } from '../lib/api';
import type { Profile } from '@shared/types';

export interface AuthUser {
  id: string;
  email: string;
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

  async function login(email: string, password: string, turnstileToken?: string) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });
    if (error || !data.session) {
      throw new Error(error?.message || 'Login failed');
    }
    // Also hit Worker login for audit + Turnstile verification
    await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, turnstileToken })
    }).catch(() => {
      // Worker login is best-effort audit; Supabase session is source of truth
    });
  }

  async function logout() {
    await supabase.auth.signOut();
    setProfile(null);
  }

  return { profile, loading, login, logout };
}
