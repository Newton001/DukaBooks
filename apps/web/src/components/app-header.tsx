import { getLocale, getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Link } from '@/i18n/navigation';
import { signOut } from '@/lib/actions/auth';
import { switchOrganization } from '@/lib/actions/org';
import { getSession } from '@/lib/session';
import { LanguageSwitch } from './language-switch';

/** Top bar of the signed-in area. Links appear only when the role allows them (permission matrix). */
export async function AppHeader() {
  const [s, t, locale] = await Promise.all([getSession(), getTranslations(), getLocale()]);
  if (!s) return null;
  const can = (p: string) => s.permissions.has(p);
  const links = [
    { href: '/home', label: t('nav.home'), show: true },
    { href: '/settings', label: t('nav.settings'), show: !!s.org },
    { href: '/settings/people', label: t('nav.people'), show: !!s.org },
    { href: '/settings/period', label: t('nav.period'), show: can('period.lock') },
    { href: '/settings/audit', label: t('nav.audit'), show: can('audit.view') },
  ] as const;
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-3 px-4 py-3">
        <Link href="/home" className="font-display font-bold text-accent">
          Duka Books
        </Link>
        {s.orgs.length > 1 ? (
          <form action={switchOrganization} className="flex items-center gap-2">
            <input type="hidden" name="locale" value={locale} />
            <label htmlFor="org-switch" className="sr-only">
              {t('nav.switchBusiness')}
            </label>
            <select
              id="org-switch"
              name="org"
              defaultValue={s.org?.id}
              className="min-h-9 max-w-48 rounded-lg border border-line bg-surface px-2 text-sm"
            >
              {s.orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <button type="submit" className="min-h-9 rounded-lg border border-line px-2 text-sm">
              {t('common.continue')}
            </button>
          </form>
        ) : s.org ? (
          <span className="truncate text-sm font-semibold" data-testid="org-name">
            {s.org.name}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <Suspense>
            <LanguageSwitch />
          </Suspense>
          <form action={signOut}>
            <input type="hidden" name="locale" value={locale} />
            <button type="submit" className="min-h-9 rounded-lg border border-line px-3 text-sm">
              {t('common.signOut')}
            </button>
          </form>
        </div>
        <nav aria-label="Main" className="-mx-1 flex w-full gap-1 overflow-x-auto text-sm">
          {links
            .filter((l) => l.show)
            .map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="whitespace-nowrap rounded-md px-2 py-2 text-muted hover:bg-soft hover:text-ink"
              >
                {l.label}
              </Link>
            ))}
        </nav>
      </div>
    </header>
  );
}
