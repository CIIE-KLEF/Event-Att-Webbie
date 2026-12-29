// Home route for each signed-in role. Keeps role redirects in one place so
// login, MFA and guards send people to the right dashboard.
export function roleHome(role: string | null | undefined): string {
  switch (role) {
    case 'faculty':
      return '/faculty/mentees';
    case 'admin':
      return '/admin/users';
    case 'student':
      return '/dashboard';
    default:
      return '/';
  }
}
