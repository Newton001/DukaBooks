/**
 * Test harness: a real Postgres (PGlite, in-process) with the Supabase pieces our migrations rely on
 * (anon/authenticated/service_role roles, auth.users, auth.uid(), the extensions schema, default grants),
 * then every migration in order. Lets us test RLS, triggers and permissions without Docker.
 * CI additionally runs the migrations on the real Supabase stack (see .github/workflows/ci.yml).
 */
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SUPABASE_SHIM = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create schema auth;
create schema extensions;
grant usage on schema public, extensions, auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, phone text, raw_user_meta_data jsonb not null default '{}'::jsonb);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

export async function freshDb(): Promise<PGlite> {
  const db = new PGlite({ extensions: { btree_gist } });
  await db.exec(SUPABASE_SHIM);
  const dir = join(__dirname, '..', 'migrations');
  for (const f of readdirSync(dir)
    .filter((x) => x.endsWith('.sql'))
    .sort()) {
    await db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  return db;
}

export type Role = 'authenticated' | 'anon' | 'service_role';

/** Runs SQL as a signed-in user (RLS applies), like a request through PostgREST. */
export async function as<T = Record<string, unknown>>(
  db: PGlite,
  user: string | null,
  sql: string,
  params: unknown[] = [],
  role: Role = 'authenticated',
  device = 'test-device',
): Promise<T[]> {
  const claims = user ? JSON.stringify({ sub: user, role }) : '';
  await db.query(
    `select set_config('request.jwt.claims', $1, false), set_config('request.headers', $2, false)`,
    [claims, JSON.stringify({ 'x-device-id': device })],
  );
  await db.exec(`set role ${role}`);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
    await db.query(
      `select set_config('request.jwt.claims', '', false), set_config('request.headers', '', false)`,
    );
  }
}

export async function addUser(
  db: PGlite,
  id: string,
  email: string | null,
  opts: { phone?: string; meta?: Record<string, unknown> } = {},
) {
  await db.query(
    'insert into auth.users (id, email, phone, raw_user_meta_data) values ($1, $2, $3, $4)',
    [id, email, opts.phone ?? null, JSON.stringify(opts.meta ?? {})],
  );
}

let n = 0;
/** A deterministic UUID for tests. */
export function uuid(): string {
  n++;
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}
