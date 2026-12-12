import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { LanguageSwitch } from '@/components/language-switch';
import { Link } from '@/i18n/navigation';

export default async function Home() {
  const t = await getTranslations('landing');
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="flex justify-end">
        <Suspense>
          <LanguageSwitch />
        </Suspense>
      </div>
      <header>
        <p className="text-sm font-semibold uppercase tracking-wide text-accent">Duka Books</p>
        <h1 className="mt-1 font-display text-3xl font-bold">{t('tagline')}</h1>
        <p className="mt-3 text-muted">{t('intro')}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link
            href="/signup"
            className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-accent-ink"
          >
            {t('start')}
          </Link>
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center rounded-lg border border-line bg-surface px-4 font-semibold"
          >
            {t('signIn')}
          </Link>
        </div>
      </header>
      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="font-semibold">{t('sampleTitle')}</h2>
        <p className="mt-1 text-sm text-muted">{t('sampleBody')}</p>
        <Link
          href="/demo"
          className="mt-3 inline-block font-semibold text-accent underline-offset-2 hover:underline"
        >
          {t('sampleLink')}
        </Link>
      </div>
    </main>
  );
}
