import { useEffect, useRef, useState } from 'react';

interface IdleTimeoutOptions {
  timeoutMs: number;
  warningMs: number;
  onExpire: () => void;
}

export function useIdleTimeout({ timeoutMs, warningMs, onExpire }: IdleTimeoutOptions) {
  const [showWarning, setShowWarning] = useState(false);
  const lastActivityRef = useRef(Date.now());
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'];
    const updateActivity = () => {
      lastActivityRef.current = Date.now();
      setShowWarning(false);
    };

    events.forEach((e) => window.addEventListener(e, updateActivity, { passive: true }));

    // Time spent in a hidden tab does not count as inactivity. When the user
    // comes back, the countdown starts again from that moment.
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        lastActivityRef.current = Date.now();
        setShowWarning(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = timeoutMs - elapsed;

      if (remaining <= 0) {
        onExpireRef.current();
        return;
      }

      if (remaining <= warningMs) {
        setShowWarning(true);
      } else {
        setShowWarning(false);
      }
    }, 5000);

    return () => {
      events.forEach((e) => window.removeEventListener(e, updateActivity));
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(interval);
    };
  }, [timeoutMs, warningMs]);

  return showWarning;
}
