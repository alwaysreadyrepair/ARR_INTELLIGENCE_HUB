/* The one place a Supabase client is created. Scoped to the signed-in Hub user: the publishable key is the apikey
 * and the user's JWT is the bearer token, so row-level security and table grants see role `authenticated`. The
 * secret key never reaches the Worker (README, "Connecting Supabase"). */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseEnv { SUPABASE_URL?: string; SUPABASE_PUBLISHABLE_KEY?: string }

export function supabaseDb(env: SupabaseEnv, accessToken: string | undefined): SupabaseClient {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Supabase is not configured: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are required.');
  return createClient(url, key, {
    global: { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
}
