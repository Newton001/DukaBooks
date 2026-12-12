import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Loading } from '@/components/loading';
import { SettingsForm } from '@/components/org-forms';
import { Card, PageTitle } from '@/components/ui';
import { Link } from '@/i18n/navigation';
import { requireOrg } from '@/lib/guard';

export const metadata: Metadata = { title: 'Settings' };

async function Body() {
  const [s, t] = await Promise.all([requireOrg(), getTranslations()]);
  return (
    <>
      <PageTitle>{t('settings.title')}</PageTitle>
      <Card>
        <SettingsForm org={s.org} canEdit={s.permissions.has('settings.manage')} />
      </Card>
      <Link href={{ pathname: '/onboarding', query: { new: '1' } }} className="text-sm text-accent">
        {t('nav.newBusiness')}
      </Link>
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
