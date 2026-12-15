import { createContext, useContext } from 'react';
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
  accessToken?: string;
  refreshToken?: string;
}

export interface AuthState {
  profile: Profile | null;
  loading: boolean;
  login: (
    email: string,
    password: string,
    captcha: { captchaId: string; captchaAnswer: string }
  ) => Promise<LoginResult>;
  logout: () => Promise<void>;
  setProfile: (profile: Profile | null) => void;
}

// One session shared by every page. Provided once in AuthProvider, so pages do
// not each fetch the profile on mount.
export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
