import { Outlet, NavLink } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { OfflineBanner } from '../common/OfflineBanner';
import { ThemeToggle } from '../common/ThemeToggle';
import { SessionWarning } from '../common/SessionWarning';
import { cn } from '../../lib/utils';
import type { PermissionKey, UserRole } from '@shared/types';

interface NavItem {
  to: string;
  label: string;
  short?: string;
  roles: UserRole[];
  permission?: PermissionKey;
  anyPermission?: PermissionKey[];
  end?: boolean;
}

const navLinks: NavItem[] = [
  // Student
  { to: '/dashboard', label: 'Dashboard', roles: ['student'], end: true },
  { to: '/events', label: 'Events', short: 'Events', roles: ['student', 'faculty', 'admin'] },
  { to: '/new-event', label: 'New event request', short: 'Request', roles: ['student'] },
  { to: '/history', label: 'History', roles: ['student'] },
  { to: '/profile', label: 'My profile', short: 'Profile', roles: ['student'] },

  // Faculty
  { to: '/faculty/students', label: 'My students', short: 'Students', roles: ['faculty'] },
  { to: '/faculty/queue', label: 'Requests', short: 'Requests', roles: ['faculty'] },
  { to: '/faculty/decided', label: 'My decisions', short: 'Decisions', roles: ['faculty'] },
  { to: '/faculty/logs', label: 'Logs', short: 'Logs', roles: ['faculty'] },
  { to: '/admin/events', label: 'Manage events', short: 'Manage', roles: ['faculty', 'admin'], permission: 'events.view' },
  { to: '/admin/users', label: 'People', short: 'People', roles: ['faculty', 'admin'], anyPermission: ['admin.accounts.reset', 'admin.access.manage'] },
  { to: '/admin/permissions', label: 'Permissions', short: 'Access', roles: ['faculty'], anyPermission: ['faculty.permissions.manage', 'admin.access.manage'] },
  { to: '/admin/audit', label: 'Audit log', short: 'Audit', roles: ['faculty', 'admin'], anyPermission: ['admin.logs.view'] },
  { to: '/profile', label: 'My profile', short: 'Profile', roles: ['faculty'] },

  // Admin
  { to: '/admin/users', label: 'People', roles: ['admin'] },
  { to: '/admin/requests', label: 'Requests', roles: ['admin'] },
  { to: '/admin/permissions', label: 'Permissions', short: 'Access', roles: ['admin'] },
  { to: '/admin/settings', label: 'Approval order', short: 'Approvals', roles: ['admin'] },
  { to: '/admin/import', label: 'Import students', short: 'Import', roles: ['admin'] },
  { to: '/admin/audit', label: 'Audit log', short: 'Audit', roles: ['admin'] }
];

const roleLabel: Record<string, string> = {
  student: 'Student',
  faculty: 'Faculty',
  admin: 'Administration'
};

export function AppShell() {
  const { profile, logout } = useAuth();
  if (!profile) return null;

  const granted = new Set(profile.permissions || []);
  const links = navLinks.filter((link) => {
    if (!link.roles.includes(profile.role)) return false;
    if (link.permission && !(profile.role === 'admin' || granted.has(link.permission))) return false;
    if (link.anyPermission) {
      return profile.role === 'admin' || link.anyPermission.some((key) => granted.has(key));
    }
    return true;
  });
  const roleName = roleLabel[profile.role] || profile.role;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <OfflineBanner />
      <SessionWarning onLogout={logout} />

      {/* Desktop rail */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[248px] flex-col border-r border-line bg-card px-4 py-6 md:flex">
        <div className="px-2">
          <img src="/logo.webp" alt="KL MDI&E" className="h-9 w-auto" width="90" height="36" />
          <p className="mt-3 font-display text-[15px] leading-tight tracking-tight">
            Student Requests &amp; Permissions
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">MDIE department, KL University</p>
        </div>

        <p className="mb-2 mt-9 px-2 text-[11px] font-semibold text-muted-foreground">{roleName}</p>
        <nav aria-label="Primary navigation" className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
          {links.map((link) => (
            <NavLink
              key={`${link.to}-${link.label}`}
              to={link.to}
              end={link.end}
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

        <div className="mt-4 border-t border-line pt-4">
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
          <img src="/logo.webp" alt="KL MDI&E" className="h-6 w-auto" width="60" height="24" />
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
        <div className="mx-auto w-full max-w-[980px]">
          <Outlet />
        </div>
      </main>

      {/* Mobile bottom nav: scrolls sideways when there are many links */}
      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex overflow-x-auto border-t border-line bg-card md:hidden"
      >
        {links.map((link) => (
          <NavLink
            key={`m-${link.to}-${link.label}`}
            to={link.to}
            end={link.end}
            className={({ isActive }) =>
              cn(
                'min-w-[74px] flex-1 border-t-2 px-2 py-2.5 text-center text-[11.5px] font-medium leading-tight transition-colors',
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
