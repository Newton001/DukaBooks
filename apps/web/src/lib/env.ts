import { z } from 'zod';

/**
 * Environment variables, validated once. Secrets come only from the environment (or the host's
 * secret store); nothing is committed. See .env.example at the repo root.
 *
 * Supabase variables are optional while developing the ledger and demo screens, and required in
 * production (`assertProductionEnv` runs at server start, see instrumentation.ts).
 */
const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url().optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20).optional(),
  NEXT_PUBLIC_APP_URL: z.url().optional(),
});

const serverSchema = publicSchema.extend({
  SUPABASE_SECRET_KEY: z.string().min(20).optional(),
  APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
});

// NEXT_PUBLIC_* must be referenced literally so Next.js can inline them in the browser bundle.
export const publicEnv = publicSchema.parse({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || undefined,
  // The Vercel Supabase integration names it NEXT_PUBLIC_SUPABASE_ANON_KEY; accept either.
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    undefined,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || undefined,
});

export function serverEnv() {
  if (typeof window !== 'undefined') throw new Error('serverEnv() is server-only');
  return serverSchema.parse({
    ...publicEnv,
    SUPABASE_SECRET_KEY:
      process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || undefined,
    APP_ENV: process.env.APP_ENV || undefined,
  });
}

export const supabaseConfigured = Boolean(
  publicEnv.NEXT_PUBLIC_SUPABASE_URL && publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);

export function assertProductionEnv() {
  const e = serverEnv();
  if (e.APP_ENV !== 'production') return;
  const missing = (
    [
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      'SUPABASE_SECRET_KEY',
      'NEXT_PUBLIC_APP_URL',
    ] as const
  ).filter((k) => !e[k]);
  if (missing.length)
    throw new Error('Missing required environment variables: ' + missing.join(', '));
}
