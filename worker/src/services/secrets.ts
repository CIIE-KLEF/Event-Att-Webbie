import type { Env } from '../config';

// Small AES-GCM vault for short values such as the temporary faculty password.
// The key comes from the Worker secret, so a database dump alone cannot open it.

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function getKey(env: Env): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`ciie-vault:${env.SUPABASE_SERVICE_ROLE_KEY}`)
  );
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(env: Env, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await getKey(env);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value))
  );
  return `${toBase64(iv)}.${toBase64(encrypted)}`;
}

export async function decryptSecret(env: Env, payload: string | null | undefined): Promise<string | null> {
  if (!payload || !payload.includes('.')) return null;
  const [ivPart, dataPart] = payload.split('.');
  try {
    const key = await getKey(env);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(ivPart) },
      key,
      fromBase64(dataPart)
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
