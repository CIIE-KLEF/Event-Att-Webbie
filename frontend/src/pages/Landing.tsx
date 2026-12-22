import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { Button } from '../components/ui/button';
import { ThemeToggle } from '../components/common/ThemeToggle';
import { roleHome } from '../lib/roles';

const features: Array<{ title: string; detail: string }> = [
  {
    title: 'Event permission requests',
    detail: 'Students ask for permission to attend external events. Faculty approve in a fixed order and students upload proof after approval.'
  },
  {
    title: 'Published events',
    detail: 'Signed-in students can see published opportunities with deadlines, eligibility, official links and QR codes.'
  },
  {
    title: 'Clear records',
    detail: 'Every approval and administrative change is kept in a read-only audit trail.'
  }
];

// Public first screen at "/". The address stays on "/" until the visitor
// chooses an action, so nobody is sent to /login or /dashboard at start.
export function LandingPage() {
  const { profile, status, error, retry } = useAuth();
  const signedIn = status === 'authenticated' && !!profile;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex w-full max-w-[1040px] items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <img src="/logo.webp" alt="KL MDI&E" className="h-8 w-auto" width="80" height="32" />
            <div className="leading-tight">
              <p className="font-display text-[15px] tracking-tight">Student Requests &amp; Permissions</p>
              <p className="text-[11px] text-muted-foreground">MDIE department, KL University</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {signedIn ? (
              <Link to={roleHome(profile?.role)}>
                <Button size="sm">Open dashboard</Button>
              </Link>
            ) : (
              <Link to="/login">
                <Button size="sm" variant="outline">Sign in</Button>
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1040px] px-5 py-12 sm:px-8 sm:py-16">
        <section className="max-w-2xl">
          <p className="text-[12px] font-semibold text-accent-600">CIIE Student Portal</p>
          <h1 className="mt-3 font-display text-[38px] leading-[1.08] tracking-tightest sm:text-[50px]">
            Requests, approvals and events, in one place.
          </h1>
          <p className="mt-5 text-[15px] leading-relaxed text-muted-foreground">
            A single portal for CIIE students, faculty and administrators. Sign in to request event permission,
            review requests, or browse published events and opportunities.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            {signedIn ? (
              <>
                <Link to={roleHome(profile?.role)}>
                  <Button size="lg">Open my dashboard</Button>
                </Link>
                <Link to="/events">
                  <Button size="lg" variant="outline">Browse events</Button>
                </Link>
              </>
            ) : (
              <>
                <Link to="/login">
                  <Button size="lg">Sign in</Button>
                </Link>
                <Link to="/signup">
                  <Button size="lg" variant="outline">Create student account</Button>
                </Link>
              </>
            )}
          </div>

          {status === 'initialising' && (
            <p className="mt-4 text-[12.5px] text-muted-foreground">Checking your saved session…</p>
          )}
          {status === 'error' && !signedIn && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border border-line bg-muted/40 px-3 py-2 text-[12.5px] text-muted-foreground">
              <span>
                The session check did not finish{error ? `: ${error}` : '.'} You can still sign in.
              </span>
              <button type="button" onClick={retry} className="font-medium text-accent-600 underline-offset-4 hover:underline">
                Retry
              </button>
            </div>
          )}
          {signedIn && (
            <p className="mt-4 text-[12.5px] text-muted-foreground">
              Signed in as {profile?.name} ({profile?.role}).
            </p>
          )}
        </section>

        <section className="mt-14 grid gap-4 sm:grid-cols-3" aria-label="What the portal offers">
          {features.map((feature) => (
            <article key={feature.title} className="border border-line bg-card p-5 shadow-dossier">
              <h2 className="font-display text-[18px] leading-snug tracking-tight">{feature.title}</h2>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{feature.detail}</p>
            </article>
          ))}
        </section>

        <section className="mt-12 border-t border-line pt-6">
          <p className="text-[12.5px] text-muted-foreground">
            Students and faculty use their institutional email and password.
            {' '}
            <Link to="/forgot-password" className="font-medium text-accent-600 underline-offset-4 hover:underline">
              Forgot your password?
            </Link>
          </p>
        </section>
      </main>

      <footer className="border-t border-line py-6">
        <p className="mx-auto w-full max-w-[1040px] px-5 text-[12px] text-muted-foreground sm:px-8">
          Multi-Disciplinary Innovation and Entrepreneurship, KL University
        </p>
      </footer>
    </div>
  );
}
