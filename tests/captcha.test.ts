import { describe, it, expect } from 'vitest';
import { createCaptcha, verifyCaptcha } from '../worker/src/services/captcha';

function fakeEnv() {
  const store = new Map<string, string>();
  const env = {
    RATE_LIMITS: {
      put: async (k: string, v: string) => void store.set(k, v),
      get: async (k: string) => store.get(k) ?? null,
      delete: async (k: string) => void store.delete(k)
    }
  };
  return { env: env as never, store };
}

describe('typed captcha', () => {
  it('accepts the right text once, in any case, and refuses reuse', async () => {
    const { env, store } = fakeEnv();
    const { id, svg } = await createCaptcha(env);
    expect(svg).toMatch(/^<svg/);
    const code = store.get(`cap:${id}`)!;
    expect(await verifyCaptcha(env, id, code.toLowerCase() + ' ')).toBe(true);
    expect(await verifyCaptcha(env, id, code)).toBe(false);
  });

  it('refuses a wrong answer and uses up the challenge', async () => {
    const { env, store } = fakeEnv();
    const { id } = await createCaptcha(env);
    const code = store.get(`cap:${id}`)!;
    expect(await verifyCaptcha(env, id, 'ZZZZZ')).toBe(false);
    expect(await verifyCaptcha(env, id, code)).toBe(false);
  });
});
