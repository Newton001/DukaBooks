import 'server-only';
import { getLocale } from 'next-intl/server';
import { redirect } from '@/i18n/navigation';
import { getSession, type Org, type Session } from './session';

/** For pages inside the signed-in area: a session with an active business, or a redirect. */
export async function requireOrg(): Promise<Session & { org: Org }> {
  const s = await getSession();
  const locale = await getLocale();
  if (!s) redirect({ href: '/login', locale });
  if (!s!.org) redirect({ href: '/onboarding', locale });
  return s as Session & { org: Org };
}
