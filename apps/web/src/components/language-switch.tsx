'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useTransition } from 'react';
import { usePathname, useRouter } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';

/** English / Kiswahili toggle. Keeps the current page and query. */
export function LanguageSwitch() {
  const t = useTranslations('common');
  const locale = useLocale();
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div
      role="group"
      aria-label={t('language')}
      className="flex rounded-lg border border-line text-sm"
    >
      {routing.locales.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={l === locale}
          disabled={pending}
          onClick={() =>
            start(() =>
              router.replace(
                { pathname, query: Object.fromEntries(params.entries()) },
                { locale: l },
              ),
            )
          }
          className={`min-h-9 px-3 ${l === locale ? 'bg-soft font-semibold text-accent' : 'text-muted'}`}
        >
          {l === 'en' ? t('english') : t('swahili')}
        </button>
      ))}
    </div>
  );
}
