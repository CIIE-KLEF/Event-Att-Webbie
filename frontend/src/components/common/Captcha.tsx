import { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { request } from '../../lib/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

export interface CaptchaHandle {
  answer: () => { captchaId: string; captchaAnswer: string };
  refresh: () => void;
}

// Typed-text check: the student copies the characters shown in the image.
export const Captcha = forwardRef<CaptchaHandle>(function Captcha(_props, ref) {
  const [challenge, setChallenge] = useState({ id: '', src: '' });
  const [typed, setTyped] = useState('');
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setTyped('');
    try {
      const r = await request<{ id: string; svg: string }>('/api/auth/captcha');
      setChallenge({ id: r.id, src: `data:image/svg+xml;base64,${btoa(r.svg)}` });
    } catch {
      setChallenge({ id: '', src: '' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useImperativeHandle(
    ref,
    () => ({
      answer: () => ({ captchaId: challenge.id, captchaAnswer: typed.trim() }),
      refresh
    }),
    [challenge.id, typed, refresh]
  );

  return (
    <div className="space-y-2">
      <label htmlFor="captcha-answer" className="label">
        Type the characters in the image
      </label>
      <div className="flex items-center gap-2">
        {challenge.src ? (
          <img src={challenge.src} alt="Characters to type" width={160} height={50} className="rounded-md border border-line" />
        ) : (
          <div className="h-[50px] w-[160px] rounded-md bg-muted" aria-hidden="true" />
        )}
        <Button type="button" variant="ghost" size="sm" onClick={refresh} disabled={loading} aria-label="Show a new image">
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {!loading && !challenge.src && (
        <p className="text-xs text-danger">Could not load the image. Tap the refresh button to try again.</p>
      )}
      <Input
        id="captcha-answer"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={10}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
      />
    </div>
  );
});
