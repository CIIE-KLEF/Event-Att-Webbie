import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

// Cloudflare Turnstile bot check. Renders nothing when no site key is set.
const SITEKEY = import.meta.env.VITE_TURNSTILE_SITEKEY as string | undefined;
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_SRC;
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error('Bot check could not load. Check your connection and try again.'));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

export interface TurnstileHandle {
  /** Single-use token, or undefined when not yet solved (or no site key). */
  getToken: () => string | undefined;
  /** Clear the token after each attempt; tokens cannot be reused. */
  reset: () => void;
}

export const Turnstile = forwardRef<TurnstileHandle, { action: string }>(function Turnstile({ action }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const token = useRef<string | undefined>(undefined);
  const widgetId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!SITEKEY || !box.current) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(box.current, {
          sitekey: SITEKEY,
          action,
          callback: (t: string) => {
            token.current = t;
          },
          'expired-callback': () => {
            token.current = undefined;
          },
          'error-callback': () => {
            token.current = undefined;
          }
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [action]);

  useImperativeHandle(
    ref,
    () => ({
      getToken: () => token.current,
      reset: () => {
        token.current = undefined;
        if (widgetId.current) window.turnstile?.reset(widgetId.current);
      }
    }),
    []
  );

  if (!SITEKEY) return null;
  return <div ref={box} className="flex justify-center" />;
});
