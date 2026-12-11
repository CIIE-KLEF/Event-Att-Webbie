import { Outlet, NavLink } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { OfflineBanner } from '../common/OfflineBanner';
import { ThemeToggle } from '../common/ThemeToggle';
import { SessionWarning } from '../common/SessionWarning';
import { cn } from '../../lib/utils';

const navLinks: Array<{ to: string; label: string; short?: string; role: 'student' | 'faculty' | 'admin' }> = [
  { to: '/dashboard', label: 'Dashboard', role: 'student' },
  { to: '/new-event', label: 'New event request', short: 'Event', role: 'student' },
  { to: '/new-medical', label: 'Medical leave', short: 'Leave', role: 'student' },
  { to: '/history', label: 'History', role: 'student' },

  { to: '/faculty/students', label: 'My assigned students', short: 'Students', role: 'faculty' },
  { to: '/faculty/queue', label: 'Review queue', short: 'Queue', role: 'faculty' },
  { to: '/faculty/decided', label: 'My decisions', short: 'Decisions', role: 'faculty' },

  { to: '/admin/users', label: 'People', role: 'admin' },
  { to: '/admin/import', label: 'Import data', short: 'Import', role: 'admin' },
  { to: '/admin/requests', label: 'All requests', short: 'Requests', role: 'admin' },
  { to: '/admin/audit', label: 'Audit log', short: 'Audit', role: 'admin' },
  { to: '/admin/settings', label: 'Approval setup', short: 'Setup', role: 'admin' },
  { to: '/profile', label: 'My profile', short: 'Profile', role: 'student' },
  { to: '/profile', label: 'My profile', role: 'faculty' }
];

const roleLabel: Record<string, string> = {
  student: 'Student',
  faculty: 'Faculty',
  admin: 'Administration'
};

export function AppShell() {
  const { profile, logout } = useAuth();
  if (!profile) return null;

  const links = navLinks.filter((l) => l.role === profile.role);
  const roleName = roleLabel[profile.role] || profile.role;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <OfflineBanner />
      <SessionWarning onLogout={logout} />

      {/* Desktop rail */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[248px] flex-col border-r border-line bg-card px-4 py-6 md:flex">
        <div className="px-2">
          <img src="/logo.webp" alt="KL MDI&E" className="h-9 w-auto" />
          <p className="mt-3 font-display text-[15px] leading-tight tracking-tight">
            Student Requests &amp; Permissions
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">MDIE department, KL University</p>
        </div>

        <p className="mb-2 mt-9 px-2 text-[11px] font-semibold text-muted-foreground">{roleName}</p>
        <nav aria-label="Primary navigation" className="flex flex-col gap-0.5">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                cn(
                  'relative border-l-2 py-2 pl-3 pr-2 text-[13.5px] font-medium transition-colors',
                  isActive
                    ? 'border-primary-500 bg-primary-50 text-primary-700'
                    : 'border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                )
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto border-t border-line pt-4">
          <NavLink to="/profile" className="flex items-center gap-2.5 px-2">
            {profile.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt=""
                className="h-9 w-9 rounded-full object-cover ring-1 ring-line"
              />
            ) : (
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-[13px] font-semibold text-muted-foreground">
                {profile.name?.slice(0, 1).toUpperCase() || 'U'}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold">{profile.name}</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">{profile.dept}</span>
            </span>
          </NavLink>
          <div className="mt-3">
            <ThemeToggle />
          </div>
          <button
            type="button"
            onClick={logout}
            className="mt-2 w-full border border-line px-3 py-2 text-left text-[12.5px] font-medium text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-card px-4 py-3 md:hidden">
        <div className="flex items-center gap-2.5">
          <img src="/logo.webp" alt="KL MDI&E" className="h-6 w-auto" />
          <div>
            <p className="font-display text-[13px] leading-tight tracking-tight">Student Requests &amp; Permissions</p>
            <p className="mt-0.5 text-[10px] text-muted-foreground">MDIE department, KL University</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <ThemeToggle iconOnly />
          <NavLink to="/profile" className="text-[12.5px] font-medium text-accent-600">
            Profile
          </NavLink>
          <button
            type="button"
            onClick={logout}
            className="text-[12.5px] font-medium text-muted-foreground underline decoration-line underline-offset-4"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="px-4 pb-24 pt-6 sm:px-8 md:ml-[248px] md:pb-14 md:pt-10">
        <div className="mx-auto w-full max-w-[880px]">
          <Outlet />
        </div>
      </main>

      {/* Mobile bottom nav */}
      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-card md:hidden"
        style={{ gridTemplateColumns: `repeat(${Math.min(links.length, 5)}, minmax(0, 1fr))` }}
      >
        {links.slice(0, 5).map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            className={({ isActive }) =>
              cn(
                'border-t-2 py-2.5 text-center text-[11.5px] font-medium leading-tight transition-colors',
                isActive
                  ? 'border-accent-500 bg-accent-50/60 text-accent-600'
                  : 'border-transparent text-muted-foreground'
              )
            }
          >
            {link.short || link.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
