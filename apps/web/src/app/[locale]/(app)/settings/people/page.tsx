import type { Metadata } from 'next';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Loading } from '@/components/loading';
import { InviteForm, MemberRow } from '@/components/org-forms';
import { Card, PageTitle } from '@/components/ui';
import { revokeInvitation } from '@/lib/actions/org';
import { requireOrg } from '@/lib/guard';
import { appOrigin } from '@/lib/origin';
import { displayKePhone } from '@/lib/phone';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'People' };

const ROLES = [
  'owner',
  'accountant',
  'manager',
  'cashier',
  'storekeeper',
  'salesman',
  'read_only',
] as const;

async function Body() {
  const [s, t, f] = await Promise.all([requireOrg(), getTranslations(), getFormatter()]);
  const supabase = await createClient();
  const canManage = s.permissions.has('members.manage');
  const [{ data: members }, invites, { data: matrix }, { data: perms }] = await Promise.all([
    supabase.rpc('org_members', { p_org: s.org.id }),
    canManage
      ? supabase
          .from('invitations')
          .select('id, email, phone, role, expires_at')
          .eq('org_id', s.org.id)
          .is('accepted_at', null)
          .is('revoked_at', null)
          .gt('expires_at', new Date().toISOString())
          .order('created_at', { ascending: false })
      : Promise.resolve({
          data: [] as {
            id: string;
            email: string | null;
            phone: string | null;
            role: string;
            expires_at: string;
          }[],
        }),
    supabase.from('role_permissions').select('role, permission'),
    supabase.from('permissions').select('permission, description').order('permission'),
  ]);
  const has = new Set((matrix ?? []).map((r) => `${r.role}|${r.permission}`));
  type M = {
    user_id: string;
    role: string;
    full_name: string | null;
    email: string | null;
    phone: string | null;
  };
  return (
    <>
      <PageTitle intro={t('people.intro')}>{t('people.title')}</PageTitle>
      <Card>
        <ul>
          {((members ?? []) as M[]).map((m) => (
            <MemberRow
              key={m.user_id}
              member={m}
              isMe={m.user_id === s.userId}
              canManage={canManage}
            />
          ))}
        </ul>
      </Card>
      {canManage ? (
        <>
          <Card title={t('people.inviteTitle')}>
            <p className="mb-3 text-sm text-muted">{t('people.inviteIntro')}</p>
            <InviteForm orgName={s.org.name} inviter={s.name} baseUrl={await appOrigin()} />
          </Card>
          <Card title={t('people.pending')}>
            {invites.data?.length ? (
              <ul>
                {invites.data.map((i) => (
                  <li
                    key={i.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 last:border-0"
                  >
                    <span className="text-sm">
                      <b>{i.email ?? displayKePhone(i.phone ?? '')}</b> · {t(`roles.${i.role}`)} ·{' '}
                      <span className="text-muted">
                        {t('people.expires', {
                          date: f.dateTime(new Date(i.expires_at), {
                            day: 'numeric',
                            month: 'short',
                          }),
                        })}
                      </span>
                    </span>
                    <form action={revokeInvitation}>
                      <input type="hidden" name="id" value={i.id} />
                      <button
                        type="submit"
                        className="min-h-9 rounded-lg border border-line px-3 text-sm"
                      >
                        {t('people.cancelInvite')}
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">{t('people.noPending')}</p>
            )}
          </Card>
        </>
      ) : null}
      <Card title={t('people.matrixTitle')}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th scope="col" className="py-1 text-left" />
                {ROLES.map((r) => (
                  <th key={r} scope="col" className="px-1 py-1 text-center font-semibold">
                    {t(`roles.${r}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(perms ?? []).map((p) => (
                <tr key={p.permission} className="border-t border-line">
                  <th scope="row" className="py-1 pr-2 text-left font-normal">
                    {t.has(`permissions.${p.permission.replace('.', '_')}`)
                      ? t(`permissions.${p.permission.replace('.', '_')}`)
                      : p.description}
                  </th>
                  {ROLES.map((r) => (
                    <td key={r} className="text-center">
                      {has.has(`${r}|${p.permission}`) ? (
                        <span aria-label="yes">✓</span>
                      ) : (
                        <span aria-label="no" className="text-muted">
                          ·
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
