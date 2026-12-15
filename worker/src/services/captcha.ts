import type { Env } from '../config';

// Typed-text check. The answer is kept in KV for 5 minutes and deleted on the first check.
// Letters that look alike (0/O, 1/I/L) are left out of the alphabet.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TTL_SECONDS = 5 * 60;

function randomInt(max: number): number {
  const b = new Uint8Array(1);
  crypto.getRandomValues(b);
  return b[0] % max;
}

function render(code: string): string {
  const glyphs = [...code]
    .map((ch, i) => {
      const x = 18 + i * 28;
      return `<text x="${x}" y="${34 + randomInt(7) - 3}" font-size="30" font-family="monospace" font-weight="700" fill="#1f2937" transform="rotate(${randomInt(40) - 20} ${x} 26)">${ch}</text>`;
    })
    .join('');
  const lines = Array.from(
    { length: 4 },
    () => `<line x1="${randomInt(160)}" y1="${randomInt(50)}" x2="${randomInt(160)}" y2="${randomInt(50)}" stroke="#9ca3af" stroke-width="1.5"/>`
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="50" viewBox="0 0 160 50"><rect width="160" height="50" fill="#f3f4f6"/>${lines}${glyphs}</svg>`;
}

// The answer is saved in the background, so the image is returned without waiting for the KV write.
// The caller must wait on `saved` (executionCtx.waitUntil) before the answer can be checked.
export function createCaptcha(env: Env): { id: string; svg: string; saved: Promise<unknown> } {
  const id = crypto.randomUUID();
  const code = Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  const saved = env.RATE_LIMITS.put(`cap:${id}`, code, { expirationTtl: TTL_SECONDS });
  return { id, svg: render(code), saved };
}

// shortcut: KV is eventually consistent, so a replayed answer could pass for a few seconds in another location. Upgrade to a Durable Object for strict single use.
export async function verifyCaptcha(env: Env, id: string, answer: string): Promise<boolean> {
  const key = `cap:${id}`;
  const expected = await env.RATE_LIMITS.get(key);
  await env.RATE_LIMITS.delete(key); // single use, even when the answer is wrong
  return !!expected && expected === answer.trim().toUpperCase();
}
