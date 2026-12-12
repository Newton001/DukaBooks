import { createServerClient } from '@supabase/ssr';
import createIntlMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { routing } from './i18n/routing';

const handleI18n = createIntlMiddleware(routing);

/** Pages that need a signed-in user (paths without the locale prefix). */
const PROTECTED = ['/home', '/settings', '/onboarding'];
export const DEVICE_COOKIE = 'duka_device';

function stripLocale(pathname: string): { locale: string; path: string } {
  for (const l of routing.locales) {
    if (pathname === `/${l}`) return { locale: l, path: '/' };
    if (pathname.startsWith(`/${l}/`)) return { locale: l, path: pathname.slice(l.length + 1) };
  }
  return { locale: routing.defaultLocale, path: pathname };
}

/**
 * 1. Locale routing (next-intl): /sw/... for Swahili, no prefix for English.
 * 2. Device id cookie, sent to the database with every request so the audit log records the device.
 * 3. Supabase session refresh.
 * 4. Redirect to sign-in for protected pages.
 */
export async function proxy(request: NextRequest) {
  const response = handleI18n(request);

  if (!request.cookies.get(DEVICE_COOKIE)) {
    const id = crypto.randomUUID();
    request.cookies.set(DEVICE_COOKIE, id);
    response.cookies.set(DEVICE_COOKIE, id, {
      httpOnly: false,
      sameSite: 'lax',
      secure: request.nextUrl.protocol === 'https:',
      maxAge: 60 * 60 * 24 * 365 * 5,
      path: '/',
    });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  // Validates and refreshes the session. Keep it straight after createServerClient.
  const { data } = await supabase.auth.getClaims();

  const { locale, path } = stripLocale(request.nextUrl.pathname);
  const needsUser = PROTECTED.some((p) => path === p || path.startsWith(p + '/'));
  if (needsUser && !data?.claims) {
    const login = new URL(
      `${locale === routing.defaultLocale ? '' : '/' + locale}/login`,
      request.url,
    );
    login.searchParams.set('next', path + request.nextUrl.search);
    const redirect = NextResponse.redirect(login);
    for (const c of response.cookies.getAll()) redirect.cookies.set(c);
    return redirect;
  }
  return response;
}

export const config = {
  // Everything except API routes, auth callbacks, Next.js internals and files with an extension.
  matcher: '/((?!api|auth|_next|_vercel|.*\\..*).*)',
};
