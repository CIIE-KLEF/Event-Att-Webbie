import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { request, ApiRequestError } from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { AuthShell } from '../../components/layout/AuthShell';

interface SetupData {
  secret: string;
  otpauthUrl: string;
  issuer: string;
}

export function MfaSetupPage() {
  const { profile, loading, logout } = useAuth();
  const navigate = useNavigate();
  const [setup, setSetup] = useState<SetupData | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [code, setCode] = useState('');
  const [starting, setStarting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  useEffect(() => {
    if (!setup?.otpauthUrl) return;
    QRCode.toDataURL(setup.otpauthUrl, { width: 240, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [setup]);

  useEffect(() => {
    if (loading) return;
    if (!profile) {
      navigate('/login', { replace: true });
      return;
    }
    if (profile.role === 'faculty' && profile.must_change_password) {
      navigate('/onboarding/password', { replace: true });
    }
  }, [loading, profile, navigate]);

  // Show the QR straight away. The ref stops a second secret when effects run twice.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (loading || !profile || autoStarted.current) return;
    if (profile.role !== 'faculty' || profile.must_change_password || profile.mfa_enabled) return;
    autoStarted.current = true;
    start();
  }, [loading, profile]);

  async function start() {
    setStarting(true);
    try {
      const result = await request<SetupData>('/api/onboarding/mfa/setup', { method: 'POST' });
      setSetup(result);
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'Could not start MFA setup.');
    } finally {
      setStarting(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setVerifying(true);
    try {
      const result = await request<{ recoveryCodes: string[] }>('/api/onboarding/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ code })
      });
      setRecoveryCodes(result.recoveryCodes);
      toast.success('Two-factor authentication is on.');
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? err.message : 'The code is not correct.');
    } finally {
      setVerifying(false);
    }
  }

  async function signInAgain() {
    await logout();
    sessionStorage.removeItem('mfaToken');
    sessionStorage.removeItem('mfaTicket');
    window.location.href = '/login';
  }

  return (
    <AuthShell>
      <div className="flex items-center gap-2 text-[12px] font-semibold text-accent-600">
        <span className="h-px w-6 bg-accent-600" aria-hidden="true" />
        Step 2 of 2 · Two-factor authentication
      </div>
      <h1 className="mt-4 font-display text-[30px] leading-tight tracking-tight">Add your authenticator</h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
        Every faculty login needs a 6-digit code. Use Google Authenticator, Microsoft Authenticator,
        Authy or any TOTP app.
      </p>

      {recoveryCodes.length > 0 ? (
        <div className="mt-7 space-y-4">
          <div className="border border-success/30 bg-success-soft p-4">
            <p className="text-[13px] font-semibold text-success">MFA is on</p>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              Save these recovery codes now. Each code works one time.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 border border-line bg-card p-4 font-mono text-[13px]">
            {recoveryCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              navigator.clipboard?.writeText(recoveryCodes.join('\n'));
              toast.success('Recovery codes copied.');
            }}
          >
            Copy recovery codes
          </Button>
          <Button className="w-full" onClick={signInAgain}>
            Sign in again to open the dashboard
          </Button>
        </div>
      ) : (
        <div className="mt-7 space-y-5">
          {!setup ? (
            <Button className="w-full" size="lg" onClick={start} disabled={starting}>
              {starting ? 'Preparing…' : 'Generate setup key'}
            </Button>
          ) : (
            <>
              <div className="border border-line bg-card p-4">
                <p className="text-[12px] font-semibold text-muted-foreground">Scan this QR code</p>
                <div className="mt-3 flex justify-center">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="QR code for the authenticator app"
                      className="h-[240px] w-[240px] border border-line bg-white p-2"
                    />
                  ) : (
                    <div className="flex h-[240px] w-[240px] items-center justify-center border border-line bg-muted text-[12px] text-muted-foreground">
                      Preparing QR code…
                    </div>
                  )}
                </div>
                <p className="mt-3 text-[12px] text-muted-foreground">
                  Open your authenticator app, choose “Scan QR code”, and point it at the square.
                </p>
                <p className="mt-4 text-[12px] font-semibold text-muted-foreground">
                  Or type this setup key
                </p>
                <p className="mt-2 break-all font-mono text-[15px] tracking-[0.12em]">{setup.secret}</p>
                <p className="mt-2 text-[12px] text-muted-foreground">
                  Add this key to your authenticator app as a time-based (TOTP) account.
                </p>
                <a
                  href={setup.otpauthUrl}
                  className="mt-2 inline-block text-[12px] font-medium text-accent-600 hover:underline"
                >
                  Open in authenticator app
                </a>
              </div>

              <form onSubmit={verify} className="space-y-4">
                <div>
                  <label htmlFor="enroll-code" className="label">Enter the 6-digit code from the app</label>
                  <Input
                    id="enroll-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                  />
                  <p className="mt-1.5 text-[12px] text-muted-foreground">
                    The code is checked on the server. MFA turns on only after a correct code.
                  </p>
                </div>
                <Button type="submit" className="w-full" disabled={verifying || code.trim().length !== 6}>
                  {verifying ? 'Checking…' : 'Verify and turn on MFA'}
                </Button>
              </form>
            </>
          )}
        </div>
      )}
    </AuthShell>
  );
}
