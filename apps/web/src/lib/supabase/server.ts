import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { publicEnv } from '../env';

/**
 * Supabase client for Server Components, Server Actions and Route Handlers. Acts as the signed-in
 * user (RLS applies). Sends the device id so the audit log records which device made each change.
 */
export async function createClient() {
  // Signed-in data is per request: never part of a prerender or a runtime prefetch (the auth client
  // checks token expiry against the clock, which Next does not allow while prerendering). This comes
  // first so a build without Supabase env vars still succeeds; the error below is then a request error.
  await connection();
  const url = publicEnv.NEXT_PUBLIC_SUPABASE_URL;
  const key = publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key)
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.',
    );
  const store = await cookies();
  const device = store.get('duka_device')?.value;
  return createServerClient(url, key, {
    global: { headers: device ? { 'x-device-id': device } : {} },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a Server Component: cookies are read-only there. The proxy refreshes sessions.
        }
      },
    },
  });
}
