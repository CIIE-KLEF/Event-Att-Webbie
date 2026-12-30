import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './hooks/useAuth';
import { AppShell } from './components/layout/AppShell';
import { AppLoading, AuthErrorState } from './components/common/Loading';
import type { PermissionKey, UserRole } from '@shared/types';
import { roleHome } from './lib/roles';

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
const MyLogs = page(() => import('./pages/admin/AuditLog'), 'MyLogs');
const ManageEvents = page(() => import('./pages/admin/ManageEvents'), 'ManageEvents');
const EventEditor = page(() => import('./pages/admin/EventEditor'), 'EventEditor');
const FacultyPermissions = page(() => import('./pages/admin/FacultyPermissions'), 'FacultyPermissions');
const AdminAnalytics = page(() => import('./pages/admin/AdminAnalytics'), 'AdminAnalytics');
const MentorMappings = page(() => import('./pages/admin/MentorMappings'), 'MentorMappings');
const MentorDashboard = page(() => import('./pages/faculty/MentorDashboard'), 'MentorDashboard');
const FacultyDashboard = page(() => import('./pages/faculty/FacultyDashboard'), 'FacultyDashboard');
const NotificationsPage = page(() => import('./pages/Notifications'), 'Notifications');
const MfaChallengePage = page(() => import('./pages/MfaChallenge'), 'MfaChallengePage');
const PasswordSetupPage = page(() => import('./pages/onboarding/PasswordSetup'), 'PasswordSetupPage');
const MfaSetupPage = page(() => import('./pages/onboarding/MfaSetup'), 'MfaSetupPage');

function PageWrapper({ children }: { children: ReactNode }) {
  return <div className="animate-[fade-in_0.16s_ease-out] motion-reduce:animate-none">{children}</div>;
}

const roleRedirect = roleHome;

function PublicEntry() {
  const { profile, status } = useAuth();
  if (status === 'initialising') return <AppLoading label="Checking your session…" />;
  if (status === 'authenticated' && profile) {
    return <Navigate to={roleHome(profile.role)} replace />;
  }
  return <LoginPage />;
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

// Permission gate for manual URLs. The Worker still enforces every permission.
function PermissionGuard({ children, anyOf }: { children: ReactNode; anyOf: PermissionKey[] }) {
  const { profile } = useAuth();
  if (!profile) return null;
  if (profile.role === 'admin') return <>{children}</>;
  const granted = profile.permissions || [];
  if (profile.role === 'faculty' && anyOf.some((key) => granted.includes(key))) {
    return <>{children}</>;
  }
  return <Navigate to={roleRedirect(profile.role)} replace />;
}

export default function App() {
  return (
    <Suspense fallback={<AppLoading />}>
      <Routes>
        <Route path="/" element={<PublicEntry />} />
        <Route path="/login" element={<PublicEntry />} />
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
          <Route path="/notifications" element={<PageWrapper><NotificationsPage /></PageWrapper>} />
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
          <Route path="/faculty/logs" element={<PageWrapper><MyLogs /></PageWrapper>} />
          <Route path="/faculty/dashboard" element={<PageWrapper><PermissionGuard anyOf={['faculty.dashboard.view']}><FacultyDashboard /></PermissionGuard></PageWrapper>} />
          <Route path="/faculty/mentees" element={<PageWrapper><PermissionGuard anyOf={['mentor.dashboard.view']}><MentorDashboard /></PermissionGuard></PageWrapper>} />
        </Route>

        {/* Faculty with permissions and Admins: event management + permissions */}
        <Route
          element={
            <AuthGuard roles={['faculty', 'admin']}>
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/admin/events" element={<PageWrapper><PermissionGuard anyOf={['events.view.own', 'events.view.all']}><ManageEvents /></PermissionGuard></PageWrapper>} />
          <Route path="/admin/events/new" element={<PageWrapper><PermissionGuard anyOf={['events.create']}><EventEditor /></PermissionGuard></PageWrapper>} />
          <Route path="/admin/events/:eventId" element={<PageWrapper><PermissionGuard anyOf={['events.view.own', 'events.view.all', 'events.create']}><EventEditor /></PermissionGuard></PageWrapper>} />
          <Route path="/admin/permissions" element={<PageWrapper><PermissionGuard anyOf={['faculty.permissions.manage', 'admin.access.manage']}><FacultyPermissions /></PermissionGuard></PageWrapper>} />
          <Route path="/admin/users" element={<PageWrapper><PermissionGuard anyOf={['admin.accounts.reset', 'admin.access.manage']}><ManageUsers /></PermissionGuard></PageWrapper>} />
          <Route path="/admin/audit" element={<PageWrapper><PermissionGuard anyOf={['admin.logs.view']}><AuditLog /></PermissionGuard></PageWrapper>} />
        </Route>

        {/* Admin */}
        <Route
          element={
            <AuthGuard roles={['admin']}>
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/admin/requests" element={<PageWrapper><AllRequests /></PageWrapper>} />
          <Route path="/admin/import" element={<PageWrapper><ImportStudents /></PageWrapper>} />
          <Route path="/admin/settings" element={<PageWrapper><ApprovalSetup /></PageWrapper>} />
          <Route path="/admin/analytics" element={<PageWrapper><AdminAnalytics /></PageWrapper>} />
          <Route path="/admin/mentor-mappings" element={<PageWrapper><MentorMappings /></PageWrapper>} />
        </Route>

        <Route path="*" element={<ErrorPage />} />
      </Routes>
    </Suspense>
  );
}
