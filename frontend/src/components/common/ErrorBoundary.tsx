import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

function isChunkError(error: Error): boolean {
  return /dynamically imported module|Loading chunk|Importing a module script failed|Failed to fetch dynamically|error loading dynamically imported module/i.test(
    error.message || ''
  );
}

// Catches render errors and failed code chunks, so the user sees a clear
// message with a Reload button instead of a blank page.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ui-error]', error.message, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const chunk = isChunkError(this.state.error);
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-6 py-12 text-foreground">
        <div className="w-full max-w-md border border-line bg-card p-8 text-center shadow-dossier">
          <img src="/logo.webp" alt="KL MDI&E" className="mx-auto h-10 w-auto" />
          <h1 className="mt-5 font-display text-2xl tracking-tight">
            {chunk ? 'A new version of the portal is ready' : 'Something went wrong'}
          </h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
            {chunk
              ? 'The page could not load its code. Reload to get the latest version. Your data is safe.'
              : 'The screen could not load. Reload the page. If this repeats, tell the portal administrator.'}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="border border-line bg-card px-4 py-2 text-[13px] font-semibold text-foreground hover:border-foreground/25"
            >
              Reload page
            </button>
            <a
              href="/login"
              className="border border-line bg-card px-4 py-2 text-[13px] font-semibold text-accent-600"
            >
              Go to sign in
            </a>
          </div>
        </div>
      </div>
    );
  }
}
