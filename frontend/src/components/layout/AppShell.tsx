import { Outlet, NavLink } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../ui/button';
import { OfflineBanner } from '../common/OfflineBanner';
import { SessionWarning } from '../common/SessionWarning';
import { cn } from '../../lib/utils';

const navLinks: Array<{ to: string; label: string; role: 'student' | 'faculty' | 'admin' }> = [
  { to: '/dashboard', label: 'Dashboard', role: 'student' },
  { to: '/new-event', label: 'New Event Request', role: 'student' },
  { to: '/new-medical', label: 'New Medical Leave', role: 'student' },
  { to: '/history', label: 'History', role: 'student' },

  { to: '/faculty/queue', label: 'Review Queue', role: 'faculty' },
  { to: '/faculty/decided', label: 'My Decisions', role: 'faculty' },

  { to: '/admin/users', label: 'Manage Faculty', role: 'admin' },
  { to: '/admin/requests', label: 'All Requests', role: 'admin' },
  { to: '/admin/audit', label: 'Audit Log', role: 'admin' }
];

export function AppShell() {
  const { profile, logout } = useAuth();
  if (!profile) return null;
  const links = navLinks.filter((l) => l.role === profile.role || (l.to === '/dashboard'));

  return (
    <div className="min-h-screen bg-background">
      <OfflineBanner />
      <SessionWarning onLogout={logout} />

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 border-r bg-background p-4 md:block">
        <div className="mb-6 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-600 font-bold text-white">
            C
          </span>
          <div>
            <p className="text-sm font-semibold leading-none">CIIE Portal</p>
            <p className="mt-1 text-xs text-muted-foreground">{profile.role.toUpperCase()}</p>
          </div>
        </div>
        <nav aria-label="Primary navigation" className="space-y-1">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                cn(
                  'block rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-primary-600 text-white'
                    : 'text-foreground hover:bg-muted'
                )
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto border-t pt-4">
          <p className="text-sm font-medium">{profile.name}</p>
          <p className="text-xs text-muted-foreground">{profile.dept}</p>
          <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={logout}>
            Log out
          </Button>
        </div>
      </aside>

      {/* Mobile bottom bar */}
      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t bg-background md:hidden"
      >
        {links.slice(0, 4).map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center gap-1 py-2 text-xs',
                isActive ? 'text-primary-600 font-semibold' : 'text-muted-foreground'
              )
            }
          >
            {link.label}
          </NavLink>
        ))}
      </nav>

      {/* Main content */}
      <main className="px-4 pb-20 pt-4 md:ml-60 md:pb-4 md:pt-6">
        <div className="mx-auto max-w-4xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
