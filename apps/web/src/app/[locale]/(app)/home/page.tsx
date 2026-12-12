import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Loading } from '@/components/loading';
import { Card, PageTitle } from '@/components/ui';
import { Link } from '@/i18n/navigation';
import { requireOrg } from '@/lib/guard';

export const metadata: Metadata = { title: 'Home' };

async function Body() {
  const [s, t] = await Promise.all([requireOrg(), getTranslations()]);
  const step1 = !!s.org.kra_pin || s.org.tax_regime !== 'none';
  // Steps 2 to 6 open with the M2 modules (accounts, products, contacts, warehouses, money).
  const steps = [
    { key: 'step1', done: step1, href: '/settings' as const },
    { key: 'step2', done: false, href: null },
    { key: 'step3', done: false, href: null },
    { key: 'step4', done: false, href: null },
    { key: 'step5', done: false, href: null },
    { key: 'step6', done: false, href: null },
  ];
  return (
    <>
      <PageTitle intro={t('home.role', { role: t(`roles.${s.role}`) })}>
        {t('home.welcome', { name: s.name })}
      </PageTitle>
      <Card title={t('home.startHere')}>
        <p className="mb-3 text-sm text-muted">{t('home.startIntro')}</p>
        <ol className="flex flex-col">
          {steps.map((st, i) => (
            <li
              key={st.key}
              className="flex items-center justify-between gap-3 border-t border-line py-3 first:border-0"
            >
              <span>
                <b>{i + 1}.</b>{' '}
                {st.done ? (
                  <span className="mr-1 rounded-full bg-soft px-2 py-0.5 text-xs font-semibold text-good">
                    {t('home.done')}
                  </span>
                ) : null}
                {t(`home.${st.key}`)}
              </span>
              {st.href ? (
                <Link
                  href={st.href}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-line px-3 text-sm font-semibold"
                >
                  {t('home.open')}
                </Link>
              ) : (
                <span className="shrink-0 text-xs text-muted">{t('common.soon')}</span>
              )}
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <Body />
    </Suspense>
  );
}
