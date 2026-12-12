import 'server-only';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { createClient } from './supabase/server';

export const ORG_COOKIE = 'duka_org';

export type Role =
  'owner' | 'accountant' | 'manager' | 'cashier' | 'storekeeper' | 'salesman' | 'read_only';

export interface Org {
  id: string;
  name: string;
  kra_pin: string | null;
  tax_regime: 'none' | 'tot' | 'vat';
  prices_include_vat: boolean;
  lock_date: string | null;
  time_zone: string;
  settings: Record<string, unknown>;
}

export interface Session {
  userId: string;
  email: string | null;
  phone: string | null;
  name: string;
  orgs: { id: string; name: string; role: Role }[];
  org: Org | null;
  role: Role | null;
  permissions: Set<string>;
}

/** The signed-in user, their businesses, the active one and their permissions in it. Once per request. */
export const getSession = cache(async (): Promise<Session | null> => {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const sub = claims?.claims?.sub;
  if (!sub) return null;
  const [{ data: profile }, { data: memberships }] = await Promise.all([
    supabase.from('profiles').select('full_name').eq('user_id', sub).maybeSingle(),
    supabase.from('memberships').select('role, organizations(id, name)').eq('user_id', sub),
  ]);
  const orgs = (memberships ?? []).flatMap((m) => {
    const o = m.organizations as unknown as { id: string; name: string } | null;
    return o ? [{ id: o.id, name: o.name, role: m.role as Role }] : [];
  });
  orgs.sort((a, b) => a.name.localeCompare(b.name));
  const wanted = (await cookies()).get(ORG_COOKIE)?.value;
  const active = orgs.find((o) => o.id === wanted) ?? orgs[0] ?? null;
  let org: Org | null = null;
  let permissions = new Set<string>();
  if (active) {
    const [{ data: o }, { data: perms }] = await Promise.all([
      supabase
        .from('organizations')
        .select('id, name, kra_pin, tax_regime, prices_include_vat, lock_date, time_zone, settings')
        .eq('id', active.id)
        .single(),
      supabase.rpc('my_permissions', { p_org: active.id }),
    ]);
    org = (o as Org | null) ?? null;
    permissions = new Set((perms as string[] | null) ?? []);
  }
  const email = (claims.claims.email as string | undefined) || null;
  const phone = (claims.claims.phone as string | undefined) || null;
  return {
    userId: sub,
    email,
    phone,
    name: profile?.full_name || email || (phone ? '+' + phone : ''),
    orgs,
    org,
    role: active?.role ?? null,
    permissions,
  };
});

/** Maps a database error to a message key in the "errors" namespace, when it is one we raise on purpose. */
export function errorKey(message: string | undefined): string | null {
  const m = /^([A-Z_]+):/.exec(message ?? '');
  const known = [
    'PERIOD_LOCKED',
    'LAST_OWNER',
    'FORBIDDEN',
    'INVITE_INVALID',
    'INVITE_USED',
    'INVITE_EXPIRED',
    'INVITE_WRONG_ACCOUNT',
    'INVALID_PHONE',
  ];
  return m && known.includes(m[1]!) ? m[1]! : null;
}
