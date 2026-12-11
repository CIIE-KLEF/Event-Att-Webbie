import type { Env } from '../config';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(input: string): Uint8Array {
  const clean = input.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function importHmacKey(secret: Uint8Array, hash: 'SHA-1' | 'SHA-256') {
  return crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash }, false, ['sign']);
}

async function hmac(secret: Uint8Array, message: string, hash: 'SHA-1' | 'SHA-256'): Promise<Uint8Array> {
  const key = await importHmacKey(secret, hash);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

/** New base32 TOTP secret (160 bits, the RFC 4226 recommendation). */
export function generateTotpSecret(bytes = 20): string {
  return base32Encode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function otpauthUrl(secret: string, account: string, issuer = 'CIIE Portal'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30'
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** 6-digit TOTP for a time step (RFC 6238). */
export async function generateTotpCode(
  secret: string,
  timestampMs = Date.now(),
  stepSeconds = 30,
  digits = 6
): Promise<string> {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBytes = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i -= 1) {
    counterBytes[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const key = await importHmacKey(base32Decode(secret), 'SHA-1');
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBytes));
  const offset = signed[signed.length - 1] & 0x0f;
  const binary =
    ((signed[offset] & 0x7f) << 24) |
    ((signed[offset + 1] & 0xff) << 16) |
    ((signed[offset + 2] & 0xff) << 8) |
    (signed[offset + 3] & 0xff);
  return (binary % 10 ** digits).toString().padStart(digits, '0');
}

/** Accept the current code and one step either side for clock drift. */
export async function verifyTotpCode(secret: string, code: string, window = 1): Promise<boolean> {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const now = Date.now();
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = await generateTotpCode(secret, now + offset * 30_000);
    if (expected === clean) return true;
  }
  return false;
}

/** Human-friendly recovery codes, e.g. K7QF-2M9X. */
export function generateRecoveryCodes(count = 8): string[] {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
    codes.push(`${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`);
  }
  return codes;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s/g, '');
}

export interface SessionTokenPayload {
  sub: string;
  kind: 'mfa' | 'ticket';
  exp: number;
}

async function tokenKey(env: Env): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`ciie-session:${env.SUPABASE_SERVICE_ROLE_KEY}`)
  );
  return new Uint8Array(digest);
}

/** Stateless signed token for the MFA session and the short-lived login ticket. */
export async function signSessionToken(
  env: Env,
  payload: Omit<SessionTokenPayload, 'exp'> & { ttlSeconds: number }
): Promise<string> {
  const body = toBase64Url(
    new TextEncoder().encode(
      JSON.stringify({ sub: payload.sub, kind: payload.kind, exp: Date.now() + payload.ttlSeconds * 1000 })
    )
  );
  const signature = await hmac(await tokenKey(env), body, 'SHA-256');
  return `${body}.${toBase64Url(signature)}`;
}

export async function verifySessionToken(
  env: Env,
  token: string | undefined | null,
  kind: SessionTokenPayload['kind']
): Promise<SessionTokenPayload | null> {
  if (!token) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = await hmac(await tokenKey(env), body, 'SHA-256');
  const received = fromBase64Url(signature);
  if (received.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected[i] ^ received[i];
  if (diff !== 0) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as SessionTokenPayload;
    if (payload.kind !== kind) return null;
    if (!payload.sub || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}
