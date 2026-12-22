import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './hooks/useAuth';
import { AppShell } from './components/layout/AppShell';
import { AppLoading, AuthErrorState } from './components/common/Loading';
import type { UserRole } from '@shared/types';

// Pages load on first visit, so the login page downloads only what it needs.
// A stale chunk after a new deploy triggers one reload instead of a dead page.
const CHUNK_RELOAD_KEY = 'ciie-chunk-reload';

const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() =>
    load()
      .then((m) => {
        try {
          sessionStorage.removeItem(CHUNK_RELOAD_KEY);
        } catch {
          // Storage is optional.
        }
        return { default: m[name] };
      })
      .catch((err) => {
        let alreadyReloaded = false;
        try {
          alreadyReloaded = sessionStorage.getItem(CHUNK_RELOAD_KEY) === '1';
          if (!alreadyReloaded) sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
        } catch {
          // Storage is optional.
        }
        if (!alreadyReloaded) {
          window.location.reload();
          return new Promise<never>(() => undefined);
        }
        throw err;
      })
  );

const LoginPage = page(() => import('./pages/Login'), 'LoginPage');
const SignupPage = page(() => import('./pages/Signup'), 'SignupPage');
const ProfilePage = page(() => import('./pages/Profile'), 'ProfilePage');
const ForgotPasswordPage = page(() => import('./pages/ResetPassword'), 'ForgotPasswordPage');
const ErrorPage = page(() => import('./pages/ErrorPage'), 'ErrorPage');
const StudentDashboard = page(() => import('./pages/student/Dashboard'), 'StudentDashboard');
const NewEventRequest = page(() => import('./pages/student/NewEventRequest'), 'NewEventRequest');
const RequestDetailPage = page(() => import('./pages/student/RequestDetail'), 'RequestDetailPage');
const HistoryPage = page(() => import('./pages/student/History'), 'HistoryPage');
const EventsPage = page(() => import('./pages/events/Events'), 'EventsPage');
const EventDetailPage = page(() => import('./pages/events/EventDetail'), 'EventDetailPage');
const ReviewQueue = page(() => import('./pages/faculty/ReviewQueue'), 'ReviewQueue');
const MyDecisions = page(() => import('./pages/faculty/MyDecisions'), 'MyDecisions');
const MyStudents = page(() => import('./pages/faculty/MyStudents'), 'MyStudents');
const ManageUsers = page(() => import('./pages/admin/ManageUsers'), 'ManageUsers');
const AllRequests = page(() => import('./pages/admin/AllRequests'), 'AllRequests');
const ImportStudents = page(() => import('./pages/admin/ImportStudents'), 'ImportStudents');
const ApprovalSetup = page(() => import('./pages/admin/ApprovalSetup'), 'ApprovalSetup');
const AuditLog = page(() => import('./pages/admin/AuditLog'), 'AuditLog');
const ManageEvents = page(() => import('./pages/admin/ManageEvents'), 'ManageEvents');
const EventEditor = page(() => import('./pages/admin/EventEditor'), 'EventEditor');
const FacultyPermissions = page(() => import('./pages/admin/FacultyPermissions'), 'FacultyPermissions');
const MfaChallengePage = page(() => import('./pages/MfaChallenge'), 'MfaChallengePage');
const PasswordSetupPage = page(() => import('./pages/onboarding/PasswordSetup'), 'PasswordSetupPage');
const MfaSetupPage = page(() => import('./pages/onboarding/MfaSetup'), 'MfaSetupPage');

function PageWrapper({ children }: { children: ReactNode }) {
  return <div className="animate-[fade-in_0.16s_ease-out] motion-reduce:animate-none">{children}</div>;
}

function roleRedirect(role: string): string {
  switch (role) {
    case 'student':
      return '/dashboard';
    case 'faculty':
      return '/faculty/queue';
    case 'admin':
      return '/admin/users';
    default:
      return '/dashboard';
  }
}

function HomeRedirect() {
  const { profile, status, error, retry } = useAuth();
  if (status === 'initialising') return <AppLoading label="Checking your session…" />;
  if (status === 'error') return <AuthErrorState message={error} onRetry={retry} />;
  if (profile) return <Navigate to={roleRedirect(profile.role)} replace />;
  return <Navigate to="/login" replace />;
}

function AuthGuard({ children, roles }: { children: ReactNode; roles?: UserRole[] }) {
  const { profile, status, error, retry } = useAuth();
  const location = useLocation();

  if (status === 'initialising') return <AppLoading label="Checking your session…" />;
  if (status === 'error') return <AuthErrorState message={error} onRetry={retry} />;

  if (status !== 'authenticated' || !profile) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // The backend enforces this too. The redirect only keeps the screens in order.
  if (profile.role === 'faculty') {
    if (profile.must_change_password) {
      return <Navigate to="/onboarding/password" replace />;
    }
    if (!profile.mfa_enabled) {
      return <Navigate to="/onboarding/mfa" replace />;
    }
    if (!sessionStorage.getItem('mfaToken')) {
      return <Navigate to="/mfa" replace />;
    }
  }

  if (roles && !roles.includes(profile.role)) {
    return <Navigate to={roleRedirect(profile.role)} replace />;
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <Suspense fallback={<AppLoading />}>
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ForgotPasswordPage />} />
        <Route path="/mfa" element={<MfaChallengePage />} />
        <Route path="/onboarding/password" element={<PasswordSetupPage />} />
        <Route path="/onboarding/mfa" element={<MfaSetupPage />} />

        {/* Any signed-in role: profile, events discovery and request details */}
        <Route
          element={
            <AuthGuard>
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/profile" element={<PageWrapper><ProfilePage /></PageWrapper>} />
          <Route path="/events" element={<PageWrapper><EventsPage /></PageWrapper>} />
          <Route path="/events/:eventId" element={<PageWrapper><EventDetailPage /></PageWrapper>} />
          <Route path="/event/:id" element={<PageWrapper><RequestDetailPage /></PageWrapper>} />
        </Route>

        {/* Student */}
        <Route
          element={
            <AuthGuard roles={['student']}>
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/dashboard" element={<PageWrapper><StudentDashboard /></PageWrapper>} />
          <Route path="/new-event" element={<PageWrapper><NewEventRequest /></PageWrapper>} />
          <Route path="/history" element={<PageWrapper><HistoryPage /></PageWrapper>} />
        </Route>

        {/* Faculty */}
        <Route
          element={
            <AuthGuard roles={['faculty']}>
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/faculty/queue" element={<PageWrapper><ReviewQueue /></PageWrapper>} />
          <Route path="/faculty/students" element={<PageWrapper><MyStudents /></PageWrapper>} />
          <Route path="/faculty/decided" element={<PageWrapper><MyDecisions /></PageWrapper>} />
        </Route>

        {/* Faculty with permissions and Admins: event management + permissions */}
        <Route
          element={
            <AuthGuard roles={['faculty', 'admin']}>
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/admin/events" element={<PageWrapper><ManageEvents /></PageWrapper>} />
          <Route path="/admin/events/new" element={<PageWrapper><EventEditor /></PageWrapper>} />
          <Route path="/admin/events/:eventId" element={<PageWrapper><EventEditor /></PageWrapper>} />
          <Route path="/admin/permissions" element={<PageWrapper><FacultyPermissions /></PageWrapper>} />
        </Route>

        {/* Admin */}
        <Route
          element={
            <AuthGuard roles={['admin']}>
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/admin/users" element={<PageWrapper><ManageUsers /></PageWrapper>} />
          <Route path="/admin/requests" element={<PageWrapper><AllRequests /></PageWrapper>} />
          <Route path="/admin/audit" element={<PageWrapper><AuditLog /></PageWrapper>} />
          <Route path="/admin/import" element={<PageWrapper><ImportStudents /></PageWrapper>} />
          <Route path="/admin/settings" element={<PageWrapper><ApprovalSetup /></PageWrapper>} />
        </Route>

        <Route path="*" element={<ErrorPage />} />
      </Routes>
    </Suspense>
  );
}
