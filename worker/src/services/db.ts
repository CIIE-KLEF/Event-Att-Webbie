import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../config';

let supabaseClient: SupabaseClient | null = null;

export function getSupabase(env: Env): SupabaseClient {
  if (!supabaseClient) {
    supabaseClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return supabaseClient;
}

export async function verifySupabaseJwt(token: string, env: Env): Promise<{ valid: boolean; user?: { sub: string; email: string; role: string } }> {
  const supabase = getSupabase(env);
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) {
      return { valid: false };
    }
    return {
      valid: true,
      user: {
        sub: data.user.id,
        email: data.user.email || '',
        role: data.user.app_metadata?.role || 'user'
      }
    };
  } catch {
    return { valid: false };
  }
}
