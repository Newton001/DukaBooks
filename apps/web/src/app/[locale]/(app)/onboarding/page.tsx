import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Loading } from '@/components/loading';
import { OnboardingForm } from '@/components/org-forms';
import { Card, PageTitle } from '@/components/ui';
import { redirect } from '@/i18n/navigation';
import { getSession } from '@/lib/session';

export const metadata: Metadata = { title: 'Set up' };

async function Body({
  searchParams,
}: {
  searchParams: PageProps<'/[locale]/onboarding'>['searchParams'];
}) {
  const [s, t, locale, q] = await Promise.all([
    getSession(),
    getTranslations('onboarding'),
    getLocale(),
    searchParams,
  ]);
  if (!s) return redirect({ href: '/login', locale });
  // Already has a business: go home, unless adding another one.
  if (s.orgs.length && q.new !== '1') return redirect({ href: '/home', locale });
  return (
    <>
      <PageTitle intro={t('intro')}>{t('title')}</PageTitle>
      <Card>
        <OnboardingForm fullName={s.name.includes('@') || s.name.startsWith('+') ? '' : s.name} />
      </Card>
    </>
  );
}

export default function Page(props: PageProps<'/[locale]/onboarding'>) {
  return (
    <Suspense fallback={<Loading />}>
      <Body searchParams={props.searchParams} />
    </Suspense>
  );
}
