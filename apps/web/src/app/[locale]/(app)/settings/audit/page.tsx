import type { Metadata } from 'next';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Loading } from '@/components/loading';
import { Card, PageTitle } from '@/components/ui';
import { redirect } from '@/i18n/navigation';
import { requireOrg } from '@/lib/guard';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Audit log' };
const LIMIT = 200;

type Row = {
  id: number;
  at: string;
  actor: string | null;
  device_id: string | null;
  action: string;
  entity_id: string | null;
  details: Record<string, unknown>;
};

function describe(r: Row): string {
  const d = r.details ?? {};
  const v = (k: string) => (d[k] == null ? '' : String(d[k]));
  switch (r.action) {
    case 'tx.create':
    case 'tx.void':
      return [v('no'), v('type'), v('date'), v('reason')].filter(Boolean).join(' · ');
    case 'member.role':
      return `${v('from')} → ${v('to')}`;
    case 'member.add':
    case 'member.remove':
    case 'member.join':
      return v('role');
    case 'member.invite':
      return [v('email') || v('phone'), v('role')].filter(Boolean).join(' · ');
    case 'org.create':
      return v('name');
    default:
      return Object.keys(d).join(', ');
  }
}

async function Body() {
  const [s, t, f] = await Promise.all([requireOrg(), getTranslations(), getFormatter()]);
  if (!s.permissions.has('audit.view'))
    return redirect({ href: '/home', locale: await getLocale() });
  const supabase = await createClient();
  const [{ data: rows }, { data: members }] = await Promise.all([
    supabase
      .from('audit_log')
      .select('id, at, actor, device_id, action, entity_id, details')
      .eq('org_id', s.org.id)
      .order('id', { ascending: false })
      .limit(LIMIT),
    supabase.rpc('org_members', { p_org: s.org.id }),
  ]);
  const names = new Map(
    (
      (members ?? []) as {
        user_id: string;
        full_name: string | null;
        email: string | null;
        phone: string | null;
      }[]
    ).map((m) => [m.user_id, m.full_name || m.email || (m.phone ? '+' + m.phone : '')]),
  );
  const list = (rows ?? []) as Row[];
  return (
    <>
      <PageTitle intro={t('audit.intro')}>{t('audit.title')}</PageTitle>
      <Card>
        {list.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th scope="col" className="py-1 pr-2">
                    {t('audit.when')}
                  </th>
                  <th scope="col" className="py-1 pr-2">
                    {t('audit.who')}
                  </th>
                  <th scope="col" className="py-1 pr-2">
                    {t('audit.what')}
                  </th>
                  <th scope="col" className="py-1">
                    {t('audit.device')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top" data-action={r.action}>
                    <td className="whitespace-nowrap py-1.5 pr-2">
                      {f.dateTime(new Date(r.at), {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        timeZone: s.org.time_zone,
                      })}
                    </td>
                    <td className="py-1.5 pr-2">{(r.actor && names.get(r.actor)) || '—'}</td>
                    <td className="py-1.5 pr-2">
                      <b>
                        {t.has(`auditActions.${r.action.replace('.', '_')}`)
                          ? t(`auditActions.${r.action.replace('.', '_')}`)
                          : r.action}
                      </b>
                      <div className="text-xs text-muted">{describe(r)}</div>
                    </td>
                    <td className="py-1.5 font-mono text-xs text-muted">
                      {r.device_id ? r.device_id.slice(0, 8) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length === LIMIT ? (
              <p className="mt-2 text-xs text-muted">{t('audit.showing', { count: LIMIT })}</p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted">{t('audit.none')}</p>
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
