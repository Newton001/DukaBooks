import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { publicEnv, serverEnv } from '../env';

/**
 * Service client that bypasses RLS. Only for trusted server code: webhooks (Daraja, eTIMS),
 * background jobs and admin tasks. Never import this into a Client Component.
 */
export function createAdminClient() {
  const url = publicEnv.NEXT_PUBLIC_SUPABASE_URL;
  const key = serverEnv().SUPABASE_SECRET_KEY;
  if (!url || !key)
    throw new Error('Supabase admin client is not configured (SUPABASE_SECRET_KEY).');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
