import type { Metadata } from 'next';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Loading } from '@/components/loading';
import { PeriodForm } from '@/components/org-forms';
import { Alert, Card, PageTitle } from '@/components/ui';
import { todayIn } from '@/lib/dates';
import { requireOrg } from '@/lib/guard';

export const metadata: Metadata = { title: 'Close a period' };

async function Body() {
  const [s, t, f] = await Promise.all([requireOrg(), getTranslations('period'), getFormatter()]);
  const lock = s.org.lock_date;
  return (
    <>
      <PageTitle intro={t('intro')}>{t('title')}</PageTitle>
      <Card>
        <p className="mb-3 font-semibold" data-testid="lock-status">
          {lock
            ? t('closedTo', {
                date: f.dateTime(new Date(lock + 'T00:00:00Z'), {
                  dateStyle: 'medium',
                  timeZone: 'UTC',
                }),
              })
            : t('open')}
        </p>
        {s.permissions.has('period.lock') ? (
          <PeriodForm lockDate={lock} today={todayIn(s.org.time_zone)} />
        ) : (
          <Alert>{t('notAllowed')}</Alert>
        )}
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
