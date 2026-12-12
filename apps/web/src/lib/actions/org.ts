'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from '@/i18n/navigation';
import { routing, type Locale } from '@/i18n/routing';
import { normaliseKePhone } from '../phone';
import { errorKey, getSession, ORG_COOKIE } from '../session';
import { createClient } from '../supabase/server';

/**
 * Server actions for organisations and people. The database enforces every rule (RLS, permission
 * matrix, period lock, last owner); these check inputs and turn errors into message keys.
 * `error` keys are full paths ("errors.PERIOD_LOCKED", "onboarding.badPin", ...).
 */
export interface FormState {
  error?: string;
  ok?: string;
  token?: string;
  who?: string;
  role?: string;
}

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const localeOf = (f: FormData): Locale => {
  const l = str(f, 'locale');
  return (routing.locales as readonly string[]).includes(l) ? (l as Locale) : routing.defaultLocale;
};
const PIN = /^[A-Z]\d{9}[A-Z]$/;
const ROLES = [
  'accountant',
  'manager',
  'cashier',
  'storekeeper',
  'salesman',
  'read_only',
  'owner',
] as const;
const TAX = ['none', 'tot', 'vat'] as const;

const dbError = (message?: string): FormState => {
  const k = errorKey(message);
  return { error: k ? `errors.${k}` : 'common.somethingWrong' };
};

async function setActiveOrg(id: string) {
  (await cookies()).set(ORG_COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 365,
    path: '/',
  });
}

export async function createOrganization(_: FormState, f: FormData): Promise<FormState> {
  const name = str(f, 'name').slice(0, 120);
  const pin = str(f, 'kra_pin').toUpperCase().replace(/\s/g, '');
  const tax = str(f, 'tax_regime') as (typeof TAX)[number];
  const fullName = str(f, 'full_name').slice(0, 120);
  if (!name) return { error: 'common.required' };
  if (pin && !PIN.test(pin)) return { error: 'onboarding.badPin' };
  if (!TAX.includes(tax)) return { error: 'common.required' };
  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc('create_organization', {
    p_name: name,
    p_kra_pin: pin || null,
  });
  if (error || !id) return dbError(error?.message);
  if (tax !== 'none') await supabase.from('organizations').update({ tax_regime: tax }).eq('id', id);
  if (fullName) {
    const s = await getSession();
    if (s) await supabase.from('profiles').update({ full_name: fullName }).eq('user_id', s.userId);
  }
  await setActiveOrg(id as string);
  redirect({ href: '/home', locale: localeOf(f) });
  return {};
}

export async function switchOrganization(f: FormData) {
  const id = str(f, 'org');
  const s = await getSession();
  if (s?.orgs.some((o) => o.id === id)) await setActiveOrg(id);
  redirect({ href: '/home', locale: localeOf(f) });
}

export async function updateOrganization(_: FormState, f: FormData): Promise<FormState> {
  const s = await getSession();
  if (!s?.org) return { error: 'common.somethingWrong' };
  if (!s.permissions.has('settings.manage')) return { error: 'common.notAllowed' };
  const name = str(f, 'name').slice(0, 120);
  const pin = str(f, 'kra_pin').toUpperCase().replace(/\s/g, '');
  const tax = str(f, 'tax_regime') as (typeof TAX)[number];
  if (!name) return { error: 'common.required' };
  if (pin && !PIN.test(pin)) return { error: 'onboarding.badPin' };
  if (!TAX.includes(tax)) return { error: 'common.required' };
  const supabase = await createClient();
  const { error } = await supabase
    .from('organizations')
    .update({ name, kra_pin: pin || null, tax_regime: tax })
    .eq('id', s.org.id);
  if (error) return dbError(error.message);
  revalidatePath('/', 'layout');
  return { ok: 'settings.saved' };
}

export async function setPeriodLock(_: FormState, f: FormData): Promise<FormState> {
  const s = await getSession();
  if (!s?.org) return { error: 'common.somethingWrong' };
  if (!s.permissions.has('period.lock')) return { error: 'period.notAllowed' };
  const reopen = str(f, 'reopen') === '1';
  const date = str(f, 'lock_date');
  if (!reopen && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'common.required' };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('organizations')
    .update({ lock_date: reopen ? null : date })
    .eq('id', s.org.id)
    .select('id');
  if (error) return dbError(error.message);
  if (!data?.length) return { error: 'period.notAllowed' };
  revalidatePath('/', 'layout');
  return { ok: 'common.saved' };
}

export async function inviteMember(_: FormState, f: FormData): Promise<FormState> {
  const s = await getSession();
  if (!s?.org) return { error: 'common.somethingWrong' };
  const contact = str(f, 'contact');
  const role = str(f, 'role') as (typeof ROLES)[number];
  if (!ROLES.includes(role) || role === 'owner') return { error: 'common.required' };
  const isEmail = contact.includes('@');
  const phone = isEmail ? null : normaliseKePhone(contact);
  if (isEmail ? !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact) : !phone)
    return { error: 'people.badContact' };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('create_invitation', {
    p_org: s.org.id,
    p_role: role,
    p_email: isEmail ? contact.toLowerCase() : null,
    p_phone: phone,
  });
  if (error) return dbError(error.message);
  revalidatePath('/', 'layout');
  return { token: data as string, who: isEmail ? contact.toLowerCase() : contact, role };
}

export async function revokeInvitation(f: FormData) {
  const s = await getSession();
  if (!s?.org) return;
  const supabase = await createClient();
  await supabase
    .from('invitations')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', str(f, 'id'))
    .eq('org_id', s.org.id);
  revalidatePath('/', 'layout');
}

export async function changeRole(_: FormState, f: FormData): Promise<FormState> {
  const s = await getSession();
  if (!s?.org) return { error: 'common.somethingWrong' };
  const role = str(f, 'role') as (typeof ROLES)[number];
  if (!ROLES.includes(role)) return { error: 'common.required' };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('memberships')
    .update({ role })
    .eq('org_id', s.org.id)
    .eq('user_id', str(f, 'user'))
    .select('user_id');
  if (error) return dbError(error.message);
  if (!data?.length) return { error: 'common.notAllowed' };
  revalidatePath('/', 'layout');
  return { ok: 'common.saved' };
}

export async function removeMember(_: FormState, f: FormData): Promise<FormState> {
  const s = await getSession();
  if (!s?.org) return { error: 'common.somethingWrong' };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('memberships')
    .delete()
    .eq('org_id', s.org.id)
    .eq('user_id', str(f, 'user'))
    .select('user_id');
  if (error) return dbError(error.message);
  if (!data?.length) return { error: 'common.notAllowed' };
  revalidatePath('/', 'layout');
  return { ok: 'common.saved' };
}

export async function acceptInvitation(_: FormState, f: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('accept_invitation', { p_token: str(f, 'token') });
  if (error || !data) return dbError(error?.message);
  await setActiveOrg(data as string);
  redirect({ href: '/home', locale: localeOf(f) });
  return {};
}
