import { Link } from 'react-router-dom';
import { Button } from '../components/ui/button';

export function ErrorPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-6 text-center">
      <p className="text-5xl" aria-hidden="true">500</p>
      <h1 className="mt-4 text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 max-w-sm text-sm text-muted-foreground">
        An unexpected error occurred. Your work is safe — drafts are saved locally and no partial
        submission was recorded.
      </p>
      <div className="mt-6 flex gap-3">
        <Button onClick={() => window.location.reload()}>Retry</Button>
        <Button variant="outline" onClick={() => (window.location.href = '/login')}>
          Go to sign in
        </Button>
      </div>
      <Link to="/dashboard" className="mt-6 text-xs text-muted-foreground hover:underline">
        Or return to your dashboard
      </Link>
    </div>
  );
}
