'use client';
import { createBrowserClient } from '@supabase/ssr';
import { publicEnv } from '../env';

/** Supabase client for Client Components (POS and offline screens). RLS applies. */
export function createClient() {
  const url = publicEnv.NEXT_PUBLIC_SUPABASE_URL;
  const key = publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Supabase is not configured.');
  return createBrowserClient(url, key);
}
