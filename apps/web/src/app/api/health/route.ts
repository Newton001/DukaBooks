import { connection } from 'next/server';
import { supabaseConfigured } from '@/lib/env';

/** Liveness/readiness probe for the reverse proxy, Docker and uptime monitoring. Never cached. */
export async function GET() {
  await connection();
  return Response.json(
    {
      ok: true,
      service: 'duka-books-web',
      version: process.env.APP_VERSION ?? 'dev',
      supabase: supabaseConfigured ? 'configured' : 'not-configured',
      time: new Date().toISOString(),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
