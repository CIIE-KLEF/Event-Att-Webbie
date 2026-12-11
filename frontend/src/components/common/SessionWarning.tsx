import { useIdleTimeout } from '../../hooks/useIdleTimeout';
import { Button } from '../ui/button';

interface SessionWarningProps {
  onLogout: () => void;
}

export function SessionWarning({ onLogout }: SessionWarningProps) {
  const showWarning = useIdleTimeout({
    timeoutMs: 30 * 60 * 1000,
    warningMs: 2 * 60 * 1000,
    onExpire: onLogout
  });

  if (!showWarning) return null;

  return (
    <div
      role="alertdialog"
      aria-label="Session expiring soon"
      className="fixed bottom-4 right-4 z-50 max-w-xs rounded-xl border bg-background p-4 shadow-lg"
    >
      <p className="text-sm font-medium">Your session will expire in 2 minutes due to inactivity.</p>
      <p className="mt-1 text-xs text-muted-foreground">Any unsaved work will be kept as a draft.</p>
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={onLogout} variant="outline">
          Log out now
        </Button>
      </div>
    </div>
  );
}
