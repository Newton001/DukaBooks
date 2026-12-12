import { Suspense } from 'react';
import { Link } from '@/i18n/navigation';
import { LanguageSwitch } from '@/components/language-switch';

export default function AuthLayout({ children }: LayoutProps<'/[locale]'>) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-8">
      <div className="flex items-center justify-between">
        <Link href="/" className="font-display text-lg font-bold text-accent">
          Duka Books
        </Link>
        <Suspense>
          <LanguageSwitch />
        </Suspense>
      </div>
      {children}
    </main>
  );
}
