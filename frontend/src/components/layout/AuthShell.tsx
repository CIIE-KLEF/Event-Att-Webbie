import { ThemeToggle } from '../common/ThemeToggle';

interface AuthShellProps {
  children: React.ReactNode;
}

const facts = [
  ['Event permission', 'Faculty approvals in order, then your participation proof.'],
  ['Discover events', 'Published opportunities, deadlines, eligibility and official links.'],
  ['Record keeping', 'Every decision is kept in a read-only audit trail.']
];

export function AuthShell({ children }: AuthShellProps) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-card px-12 py-12 lg:flex">
        <div className="pointer-events-none absolute inset-y-0 right-0 w-px bg-line" aria-hidden="true" />
        <div className="flex items-center gap-3.5">
          <img src="/logo.webp" alt="KL MDI&E" className="h-10 w-auto" />
          <div>
            <p className="font-display text-xl leading-tight tracking-tight">Student Requests &amp; Permissions</p>
            <p className="mt-1 text-[12px] text-muted-foreground">MDIE department, KL University</p>
          </div>
        </div>

        <div className="max-w-md py-14">
          <h1 className="font-display text-[42px] leading-[1.08] tracking-tightest">
            Requests, recorded and decided.
          </h1>
          <p className="mt-5 text-[15px] leading-relaxed text-muted-foreground">
            One place for students to ask, for faculty to decide, and for the office to keep the
            record straight.
          </p>

          <dl className="mt-10 border-t border-line">
            {facts.map(([term, detail]) => (
              <div key={term} className="grid grid-cols-[136px_1fr] gap-4 border-b border-line py-4">
                <dt className="text-[13px] font-semibold">{term}</dt>
                <dd className="text-[13px] leading-relaxed text-muted-foreground">{detail}</dd>
              </div>
            ))}
          </dl>
        </div>

        <p className="max-w-sm text-[12px] leading-relaxed text-muted-foreground">
          Multi-Disciplinary Innovation and Entrepreneurship, KL University
        </p>
      </aside>

      <main className="relative flex items-center justify-center px-5 py-12 sm:px-8">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ThemeToggle />
        </div>
        <div className="w-full max-w-[380px]">
          <div className="mb-9 flex items-center gap-3 lg:hidden">
            <img src="/logo.webp" alt="KL MDI&E" className="h-8 w-auto" />
            <div>
              <p className="font-display text-[15px] leading-tight tracking-tight">Student Requests &amp; Permissions</p>
              <p className="mt-1 text-[11px] text-muted-foreground">MDIE department, KL University</p>
            </div>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
