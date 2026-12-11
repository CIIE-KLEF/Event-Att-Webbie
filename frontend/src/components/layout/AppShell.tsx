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

  { to: '/faculty/queue', label: 'Review queue', short: 'Queue', role: 'faculty' },
  { to: '/faculty/decided', label: 'My decisions', short: 'Decisions', role: 'faculty' },

  { to: '/admin/users', label: 'People', role: 'admin' },
  { to: '/admin/import', label: 'Import students', short: 'Import', role: 'admin' },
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
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[248px] flex-col bg-primary-700 px-4 py-6 text-white md:flex">
        <div className="flex items-center gap-3 px-2">
          <span className="seal h-10 w-10 text-lg">C</span>
          <div>
            <p className="font-display text-lg leading-none tracking-tight">CIIE Portal</p>
            <p className="mt-1.5 text-[11px] text-white/50">KLE Technological University</p>
          </div>
        </div>

        <p className="mb-2 mt-9 px-2 text-[11px] font-semibold text-white/40">{roleName}</p>
        <nav aria-label="Primary navigation" className="flex flex-col gap-0.5">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                cn(
                  'relative border-l-2 py-2 pl-3 pr-2 text-[13.5px] font-medium transition-colors',
                  isActive
                    ? 'border-accent-500 bg-white/[0.07] text-white'
                    : 'border-transparent text-white/60 hover:border-white/25 hover:text-white'
                )
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto border-t border-white/10 pt-4">
          <NavLink to="/profile" className="block px-2 text-[13px] font-semibold text-white/90 hover:text-white">
            {profile.name}
          </NavLink>
          <p className="mt-0.5 px-2 text-[11.5px] text-white/45">{profile.dept}</p>
          <div className="mt-3">
            <ThemeToggle variant="rail" />
          </div>
          <button
            type="button"
            onClick={logout}
            className="mt-2 w-full border border-white/15 px-3 py-2 text-left text-[12.5px] font-medium text-white/70 transition-colors hover:border-white/30 hover:text-white"
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-card px-4 py-3 md:hidden">
        <div className="flex items-center gap-2.5">
          <span className="seal h-8 w-8 text-sm">C</span>
          <div>
            <p className="font-display text-[15px] leading-none tracking-tight">CIIE Portal</p>
            <p className="mt-1 text-[10.5px] text-muted-foreground">{roleName}</p>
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
