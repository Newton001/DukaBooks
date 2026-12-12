import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Loading } from '@/components/loading';
import { AcceptInviteForm } from '@/components/org-forms';
import { Alert, Card, PageTitle } from '@/components/ui';
import { Link } from '@/i18n/navigation';
import { displayKePhone } from '@/lib/phone';
import { getSession } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Invitation', robots: { index: false } };

async function Body({ params }: { params: PageProps<'/[locale]/invite/[token]'>['params'] }) {
  const [{ token }, t] = await Promise.all([params, getTranslations('invite')]);
  const supabase = await createClient();
  const [{ data }, s] = await Promise.all([
    supabase.rpc('invitation_preview', { p_token: token }),
    getSession(),
  ]);
  const inv = (
    data as
      | {
          org_name: string;
          role: string;
          email: string | null;
          phone: string | null;
          status: string;
        }[]
      | null
  )?.[0];
  const tr = await getTranslations();
  if (!inv) return <Alert kind="error">{t('notFound')}</Alert>;
  if (inv.status !== 'open')
    return <Alert kind="error">{t(inv.status as 'expired' | 'used' | 'revoked')}</Alert>;
  const who = inv.email ?? displayKePhone(inv.phone ?? '');
  const next = `/invite/${token}`;
  return (
    <Card>
      <p className="mb-1">{t('body', { org: inv.org_name, role: tr(`roles.${inv.role}`) })}</p>
      <p className="mb-3 text-sm text-muted">{t('forWho', { who })}</p>
      {s ? (
        <AcceptInviteForm token={token} />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm">{t('signInFirst')}</p>
          <div className="flex gap-2">
            <Link
              href={{ pathname: '/signup', query: { next } }}
              className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-accent-ink"
            >
              {tr('auth.signUp')}
            </Link>
            <Link
              href={{ pathname: '/login', query: { next } }}
              className="inline-flex min-h-11 items-center rounded-lg border border-line px-4 font-semibold"
            >
              {tr('auth.signIn')}
            </Link>
          </div>
        </div>
      )}
    </Card>
  );
}

export default async function Page(props: PageProps<'/[locale]/invite/[token]'>) {
  const t = await getTranslations('invite');
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 py-8">
      <Link href="/" className="font-display text-lg font-bold text-accent">
        Duka Books
      </Link>
      <PageTitle>{t('title')}</PageTitle>
      <Suspense fallback={<Loading />}>
        <Body params={props.params} />
      </Suspense>
    </main>
  );
}
