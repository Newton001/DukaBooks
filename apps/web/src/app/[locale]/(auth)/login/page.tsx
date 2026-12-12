import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { SignInForm } from '@/components/auth-forms';
import { Card, PageTitle } from '@/components/ui';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth');
  return { title: t('signInTitle') };
}

export default async function Page() {
  const t = await getTranslations('auth');
  return (
    <>
      <PageTitle>{t('signInTitle')}</PageTitle>
      <Card>
        <Suspense>
          <SignInForm />
        </Suspense>
      </Card>
    </>
  );
}
