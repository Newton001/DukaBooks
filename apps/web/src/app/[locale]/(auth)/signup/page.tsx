import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { SignUpForm } from '@/components/auth-forms';
import { Card, PageTitle } from '@/components/ui';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth');
  return { title: t('signUpTitle') };
}

export default async function Page() {
  const t = await getTranslations('auth');
  return (
    <>
      <PageTitle>{t('signUpTitle')}</PageTitle>
      <Card>
        <Suspense>
          <SignUpForm />
        </Suspense>
      </Card>
    </>
  );
}
