import { Link } from 'react-router-dom';
import { Button } from '../components/ui/button';

export function ErrorPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-md border border-line bg-card p-8 text-center shadow-dossier">
        <span className="seal mx-auto h-12 w-12 text-xl">C</span>
        <p className="mt-6 font-display text-[40px] leading-none tracking-tight">404</p>
        <h1 className="mt-3 font-display text-2xl tracking-tight">This page is not on file</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
          The address does not match a page in the portal. Your saved drafts are untouched.
        </p>
        <div className="mt-7 flex justify-center gap-2">
          <Link to="/dashboard">
            <Button>Go to dashboard</Button>
          </Link>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    </div>
  );
}
