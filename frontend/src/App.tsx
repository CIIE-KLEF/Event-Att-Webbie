import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuth } from './hooks/useAuth';
import { AppShell } from './components/layout/AppShell';
import { Skeleton } from './components/common/Skeleton';

// Pages load on first visit, so the login page downloads only what it needs.
const page = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));

const LoginPage = page(() => import('./pages/Login'), 'LoginPage');
const SignupPage = page(() => import('./pages/Signup'), 'SignupPage');
const ProfilePage = page(() => import('./pages/Profile'), 'ProfilePage');
const ForgotPasswordPage = page(() => import('./pages/ResetPassword'), 'ForgotPasswordPage');
const ErrorPage = page(() => import('./pages/ErrorPage'), 'ErrorPage');
const StudentDashboard = page(() => import('./pages/student/Dashboard'), 'StudentDashboard');
const NewEventRequest = page(() => import('./pages/student/NewEventRequest'), 'NewEventRequest');
const NewMedicalLeave = page(() => import('./pages/student/NewMedicalLeave'), 'NewMedicalLeave');
const RequestDetailPage = page(() => import('./pages/student/RequestDetail'), 'RequestDetailPage');
const HistoryPage = page(() => import('./pages/student/History'), 'HistoryPage');
const ReviewQueue = page(() => import('./pages/faculty/ReviewQueue'), 'ReviewQueue');
const MyDecisions = page(() => import('./pages/faculty/MyDecisions'), 'MyDecisions');
const MyStudents = page(() => import('./pages/faculty/MyStudents'), 'MyStudents');
const ManageUsers = page(() => import('./pages/admin/ManageUsers'), 'ManageUsers');
const AllRequests = page(() => import('./pages/admin/AllRequests'), 'AllRequests');
const ImportStudents = page(() => import('./pages/admin/ImportStudents'), 'ImportStudents');
const ApprovalSetup = page(() => import('./pages/admin/ApprovalSetup'), 'ApprovalSetup');
const AuditLog = page(() => import('./pages/admin/AuditLog'), 'AuditLog');
const MfaChallengePage = page(() => import('./pages/MfaChallenge'), 'MfaChallengePage');
const PasswordSetupPage = page(() => import('./pages/onboarding/PasswordSetup'), 'PasswordSetupPage');
const MfaSetupPage = page(() => import('./pages/onboarding/MfaSetup'), 'MfaSetupPage');

function PageWrapper({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  );
}

function AuthGuard({ children, role }: { children: React.ReactNode; role?: 'student' | 'faculty' | 'admin' }) {
  const { profile, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Skeleton className="h-6 w-40" />
      </div>
    );
  }

  if (!profile) {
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

  if (role && profile.role !== role) {
    // Redirect to the correct dashboard for this role
    return <Navigate to={roleRedirect(profile.role)} replace />;
  }

  return <>{children}</>;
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

export default function App() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <Skeleton className="h-6 w-40" />
        </div>
      }
    >
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/mfa" element={<MfaChallengePage />} />
        <Route path="/onboarding/password" element={<PasswordSetupPage />} />
        <Route path="/onboarding/mfa" element={<MfaSetupPage />} />

        {/* Any signed-in role */}
        <Route
          element={
            <AuthGuard>
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/profile" element={<PageWrapper><ProfilePage /></PageWrapper>} />
        </Route>

        {/* Student */}
        <Route
          element={
            <AuthGuard role="student">
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/dashboard" element={<PageWrapper><StudentDashboard /></PageWrapper>} />
          <Route path="/new-event" element={<PageWrapper><NewEventRequest /></PageWrapper>} />
          <Route path="/new-medical" element={<PageWrapper><NewMedicalLeave /></PageWrapper>} />
          <Route path="/history" element={<PageWrapper><HistoryPage /></PageWrapper>} />
          <Route path="/event/:id" element={<PageWrapper><RequestDetailPage /></PageWrapper>} />
          <Route path="/medical/:id" element={<PageWrapper><RequestDetailPage /></PageWrapper>} />
        </Route>

        {/* Faculty */}
        <Route
          element={
            <AuthGuard role="faculty">
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/faculty/queue" element={<PageWrapper><ReviewQueue /></PageWrapper>} />
          <Route path="/faculty/students" element={<PageWrapper><MyStudents /></PageWrapper>} />
          <Route path="/faculty/decided" element={<PageWrapper><MyDecisions /></PageWrapper>} />
          <Route path="/event/:id" element={<PageWrapper><RequestDetailPage /></PageWrapper>} />
          <Route path="/medical/:id" element={<PageWrapper><RequestDetailPage /></PageWrapper>} />
        </Route>

        {/* Admin */}
        <Route
          element={
            <AuthGuard role="admin">
              <AppShell />
            </AuthGuard>
          }
        >
          <Route path="/admin/users" element={<PageWrapper><ManageUsers /></PageWrapper>} />
          <Route path="/admin/requests" element={<PageWrapper><AllRequests /></PageWrapper>} />
          <Route path="/admin/audit" element={<PageWrapper><AuditLog /></PageWrapper>} />
          <Route path="/admin/import" element={<PageWrapper><ImportStudents /></PageWrapper>} />
          <Route path="/admin/settings" element={<PageWrapper><ApprovalSetup /></PageWrapper>} />
          <Route path="/event/:id" element={<PageWrapper><RequestDetailPage /></PageWrapper>} />
          <Route path="/medical/:id" element={<PageWrapper><RequestDetailPage /></PageWrapper>} />
        </Route>

        {/* Fallback */}
        <Route path="*" element={<ErrorPage />} />
      </Routes>
    </Suspense>
  );
}
