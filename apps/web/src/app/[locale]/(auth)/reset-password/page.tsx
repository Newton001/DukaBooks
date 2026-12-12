import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { ResetForm } from '@/components/auth-forms';
import { Card, PageTitle } from '@/components/ui';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth');
  return { title: t('newPassword') };
}

export default async function Page() {
  const t = await getTranslations('auth');
  return (
    <>
      <PageTitle>{t('newPassword')}</PageTitle>
      <Card>
        <Suspense>
          <ResetForm />
        </Suspense>
      </Card>
    </>
  );
}
