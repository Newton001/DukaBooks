'use server';

import type { AuthError } from '@supabase/supabase-js';
import { redirect } from '@/i18n/navigation';
import { routing, type Locale } from '@/i18n/routing';
import { appOrigin } from '../origin';
import { normaliseKePhone, safeNext, toE164 } from '../phone';
import { createClient } from '../supabase/server';

/** Form state returned to client forms. `error` and `info` are keys in the "auth" message namespace. */
export interface AuthState {
  error?: string;
  info?: string;
  /** values echoed back, e.g. the phone number a code was sent to */
  phone?: string;
  email?: string;
}

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const localeOf = (f: FormData): Locale => {
  const l = str(f, 'locale');
  return (routing.locales as readonly string[]).includes(l) ? (l as Locale) : routing.defaultLocale;
};
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const origin = appOrigin;

const localePath = (locale: Locale, path: string) =>
  locale === routing.defaultLocale ? path : `/${locale}${path}`;

function authErrorKey(e: AuthError): string {
  if (e.status === 429 || /rate limit/i.test(e.message)) return 'tooMany';
  switch (e.code) {
    case 'invalid_credentials':
      return 'badLogin';
    case 'email_not_confirmed':
      return 'emailNotConfirmed';
    case 'otp_expired':
    case 'otp_disabled':
      return 'badCode';
    case 'weak_password':
      return 'shortPassword';
    case 'email_address_invalid':
      return 'badEmail';
    case 'validation_failed':
      return /phone/i.test(e.message) ? 'badPhone' : 'badEmail';
  }
  if (/token|otp/i.test(e.message)) return 'badCode';
  return 'somethingWrong';
}

export async function signInWithPassword(_: AuthState, f: FormData): Promise<AuthState> {
  const email = str(f, 'email').toLowerCase();
  const password = String(f.get('password') ?? '');
  if (!EMAIL.test(email)) return { error: 'badEmail', email };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: authErrorKey(error), email };
  redirect({ href: safeNext(str(f, 'next')), locale: localeOf(f) });
  return {};
}

export async function signUp(_: AuthState, f: FormData): Promise<AuthState> {
  const locale = localeOf(f);
  const email = str(f, 'email').toLowerCase();
  const password = String(f.get('password') ?? '');
  const fullName = str(f, 'full_name').slice(0, 120);
  if (!EMAIL.test(email)) return { error: 'badEmail', email };
  if (password.length < 8) return { error: 'shortPassword', email };
  const next = safeNext(str(f, 'next'), '/onboarding');
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${await origin()}/auth/confirm?next=${encodeURIComponent(localePath(locale, next))}`,
      data: { full_name: fullName, locale },
    },
  });
  if (error) return { error: authErrorKey(error), email };
  // Email confirmation off (local development): already signed in.
  if (data.session) redirect({ href: next, locale });
  return { info: 'checkEmail', email };
}

export async function sendPhoneCode(_: AuthState, f: FormData): Promise<AuthState> {
  const phone = normaliseKePhone(str(f, 'phone'));
  if (!phone) return { error: 'badPhone' };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    phone: toE164(phone),
    options: { data: { locale: localeOf(f) } },
  });
  if (error) return { error: authErrorKey(error) };
  return { info: 'codeSent', phone };
}

export async function verifyPhoneCode(_: AuthState, f: FormData): Promise<AuthState> {
  const phone = normaliseKePhone(str(f, 'phone'));
  const token = str(f, 'code').replace(/\D/g, '');
  if (!phone) return { error: 'badPhone' };
  if (token.length !== 6) return { error: 'badCode', phone, info: 'codeSent' };
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ phone: toE164(phone), token, type: 'sms' });
  if (error) return { error: authErrorKey(error), phone, info: 'codeSent' };
  redirect({ href: safeNext(str(f, 'next')), locale: localeOf(f) });
  return {};
}

export async function requestPasswordReset(_: AuthState, f: FormData): Promise<AuthState> {
  const locale = localeOf(f);
  const email = str(f, 'email').toLowerCase();
  if (!EMAIL.test(email)) return { error: 'badEmail', email };
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${await origin()}/auth/confirm?next=${encodeURIComponent(localePath(locale, '/reset-password'))}`,
  });
  // Same answer whether or not the account exists, so the form cannot be used to find accounts.
  if (error && (error.status === 429 || /rate limit/i.test(error.message)))
    return { error: 'tooMany', email };
  return { info: 'resetSent', email };
}

export async function updatePassword(_: AuthState, f: FormData): Promise<AuthState> {
  const password = String(f.get('password') ?? '');
  if (password.length < 8) return { error: 'shortPassword' };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: authErrorKey(error) };
  redirect({ href: '/home', locale: localeOf(f) });
  return {};
}

export async function signOut(f: FormData) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect({ href: '/', locale: localeOf(f) });
}
