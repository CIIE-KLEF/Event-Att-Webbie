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

    const interval = setInterval(() => {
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
      clearInterval(interval);
    };
  }, [timeoutMs, warningMs]);

  return showWarning;
}
