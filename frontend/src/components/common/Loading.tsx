interface LoadingProps {
  label?: string;
}

// Branded loading block used while a page or the session is loading.
export function AppLoading({ label = 'Loading the portal…' }: LoadingProps) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3.5 bg-background px-6 text-center text-foreground">
      <img src="/logo.webp" alt="KL MDI&E" className="h-11 w-auto" width="110" height="44" />
      <p className="font-display text-lg tracking-tight">Student Requests &amp; Permissions</p>
      <p className="text-[12px] text-muted-foreground">MDIE department, KL University</p>
      <div className="mt-1 h-[3px] w-[148px] overflow-hidden rounded-sm bg-muted" aria-hidden="true">
        <span className="block h-full w-2/5 animate-pulse bg-accent-600" />
      </div>
      <p className="text-[12.5px] text-muted-foreground" role="status" aria-live="polite">
        {label}
      </p>
    </div>
  );
}

interface ErrorStateProps {
  message?: string | null;
  onRetry: () => void;
}

export function AuthErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-md border border-line bg-card p-8 text-center shadow-dossier">
        <img src="/logo.webp" alt="KL MDI&E" className="mx-auto h-10 w-auto" />
        <h1 className="mt-5 font-display text-2xl tracking-tight">Could not check your session</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
          {message || 'The server did not answer in time. Check your connection and try again.'}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="border border-line bg-card px-4 py-2 text-[13px] font-semibold text-foreground hover:border-foreground/25"
          >
            Try again
          </button>
          <a href="/login" className="border border-line bg-card px-4 py-2 text-[13px] font-semibold text-accent-600">
            Go to sign in
          </a>
        </div>
      </div>
    </div>
  );
}
