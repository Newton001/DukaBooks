import { Suspense } from 'react';
import { AppHeader } from '@/components/app-header';

export default function AppLayout({ children }: LayoutProps<'/[locale]'>) {
  return (
    <>
      <Suspense fallback={<div className="h-24 border-b border-line bg-surface" />}>
        <AppHeader />
      </Suspense>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-6">
        {children}
      </main>
    </>
  );
}
