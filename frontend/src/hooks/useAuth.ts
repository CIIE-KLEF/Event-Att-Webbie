import { createContext, useContext } from 'react';
import type { Profile } from '@shared/types';

export type AuthStatus = 'initialising' | 'unauthenticated' | 'authenticated' | 'error';

export interface AuthUser {
  id: string;
  email: string;
}

export interface LoginResult {
  role?: 'student' | 'faculty' | 'admin';
  onboardingRequired?: 'password' | 'mfa';
  mfaRequired?: boolean;
  mfaTicket?: string;
  mfaToken?: string;
  accessToken?: string;
  refreshToken?: string;
}

export interface AuthState {
  profile: Profile | null;
  /** Explicit session state: initialising, unauthenticated, authenticated or error. */
  status: AuthStatus;
  /** True only while the initial session check is running. */
  loading: boolean;
  error: string | null;
  retry: () => void;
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
