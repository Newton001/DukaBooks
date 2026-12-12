'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useActionState, useState } from 'react';
import {
  acceptInvitation,
  changeRole,
  createOrganization,
  inviteMember,
  removeMember,
  setPeriodLock,
  updateOrganization,
  type FormState,
} from '@/lib/actions/org';
import { Alert, Button, Field, Select } from './ui';

const ROLES = [
  'owner',
  'accountant',
  'manager',
  'cashier',
  'storekeeper',
  'salesman',
  'read_only',
] as const;

function Locale() {
  return <input type="hidden" name="locale" value={useLocale()} />;
}

function Message({ state }: { state: FormState }) {
  const t = useTranslations();
  if (state.error)
    return (
      <Alert kind="error">{t.has(state.error) ? t(state.error) : t('common.somethingWrong')}</Alert>
    );
  if (state.ok) return <Alert kind="ok">{t(state.ok)}</Alert>;
  return null;
}

function TaxSelect({ value }: { value?: string }) {
  const t = useTranslations('onboarding');
  return (
    <div className="flex flex-col gap-1">
      <Select id="tax_regime" name="tax_regime" label={t('tax')} defaultValue={value ?? 'none'}>
        <option value="none">{t('taxNone')}</option>
        <option value="tot">{t('taxTot')}</option>
        <option value="vat">{t('taxVat')}</option>
      </Select>
      <p className="text-xs text-muted">{t('taxHint')}</p>
    </div>
  );
}

export function OnboardingForm({ fullName }: { fullName: string }) {
  const t = useTranslations('onboarding');
  const [state, action, pending] = useActionState(createOrganization, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Locale />
      <Field
        id="full_name"
        name="full_name"
        autoComplete="name"
        label={t('yourName')}
        defaultValue={fullName}
      />
      <Field id="name" name="name" required maxLength={120} label={t('businessName')} />
      <Field
        id="kra_pin"
        name="kra_pin"
        maxLength={11}
        autoCapitalize="characters"
        label={t('kraPin')}
        hint={t('kraPinHint')}
      />
      <TaxSelect />
      <Message state={state} />
      <Button type="submit" disabled={pending}>
        {t('create')}
      </Button>
    </form>
  );
}

export function SettingsForm({
  org,
  canEdit,
}: {
  org: { name: string; kra_pin: string | null; tax_regime: string };
  canEdit: boolean;
}) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(updateOrganization, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Locale />
      <fieldset disabled={!canEdit} className="flex flex-col gap-3">
        <Field
          id="name"
          name="name"
          required
          maxLength={120}
          label={t('onboarding.businessName')}
          defaultValue={org.name}
        />
        <Field
          id="kra_pin"
          name="kra_pin"
          maxLength={11}
          label={t('onboarding.kraPin')}
          hint={t('onboarding.kraPinHint')}
          defaultValue={org.kra_pin ?? ''}
        />
        <TaxSelect value={org.tax_regime} />
      </fieldset>
      {!canEdit ? <Alert>{t('settings.lockedOut')}</Alert> : null}
      <Message state={state} />
      {canEdit ? (
        <Button type="submit" disabled={pending}>
          {pending ? t('common.saving') : t('common.save')}
        </Button>
      ) : null}
    </form>
  );
}

export function PeriodForm({ lockDate, today }: { lockDate: string | null; today: string }) {
  const t = useTranslations('period');
  const [state, action, pending] = useActionState(setPeriodLock, {});
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-col gap-3">
        <Locale />
        <Field
          id="lock_date"
          name="lock_date"
          type="date"
          required
          max={today}
          label={t('closeUpTo')}
          defaultValue={lockDate ?? ''}
        />
        <Button type="submit" disabled={pending}>
          {t('close')}
        </Button>
      </form>
      {lockDate ? (
        <form action={action} className="flex flex-col gap-2">
          <Locale />
          <input type="hidden" name="reopen" value="1" />
          <p className="text-sm text-warn">{t('reopenWarn')}</p>
          <Button type="submit" variant="danger" disabled={pending}>
            {t('reopen')}
          </Button>
        </form>
      ) : null}
      <Message state={state} />
    </div>
  );
}

export function InviteForm({
  orgName,
  inviter,
  baseUrl,
}: {
  orgName: string;
  inviter: string;
  baseUrl: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action, pending] = useActionState(inviteMember, {});
  const [copied, setCopied] = useState(false);
  const url = state.token
    ? `${baseUrl}${locale === 'en' ? '' : '/' + locale}/invite/${state.token}`
    : '';
  const message = state.token
    ? t('people.inviteMessage', { inviter, org: orgName, role: t(`roles.${state.role}`), url })
    : '';
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-col gap-3">
        <Locale />
        <Field
          id="contact"
          name="contact"
          required
          label={t('people.inviteEmailOrPhone')}
          autoComplete="off"
        />
        <Select id="invite-role" name="role" label={t('people.role')} defaultValue="cashier">
          {ROLES.filter((r) => r !== 'owner').map((r) => (
            <option key={r} value={r}>
              {t(`roles.${r}`)}
            </option>
          ))}
        </Select>
        <Message state={state} />
        <Button type="submit" disabled={pending}>
          {t('people.invite')}
        </Button>
      </form>
      {state.token ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-good bg-soft p-3"
          data-testid="invite-link"
        >
          <p className="text-sm font-semibold">
            {t('people.inviteReady', { who: state.who ?? '' })}
          </p>
          <code className="break-all text-xs">{url}</code>
          <div className="flex flex-wrap gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-accent-ink"
            >
              {t('people.shareWhatsApp')}
            </a>
            <Button
              type="button"
              variant="plain"
              onClick={() => navigator.clipboard?.writeText(message).then(() => setCopied(true))}
            >
              {copied ? t('common.copied') : t('common.copy')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function MemberRow({
  member,
  isMe,
  canManage,
}: {
  member: {
    user_id: string;
    role: string;
    full_name: string | null;
    email: string | null;
    phone: string | null;
  };
  isMe: boolean;
  canManage: boolean;
}) {
  const t = useTranslations();
  const [roleState, roleAction, rolePending] = useActionState(changeRole, {});
  const [rmState, rmAction, rmPending] = useActionState(removeMember, {});
  const [confirm, setConfirm] = useState(false);
  const name = member.full_name || member.email || (member.phone ? '+' + member.phone : '');
  return (
    <li
      className="flex flex-col gap-2 border-b border-line py-3 last:border-0"
      data-member={member.email ?? member.phone ?? ''}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <b>{name}</b>{' '}
          {isMe ? <span className="text-xs text-muted">({t('people.you')})</span> : null}
          <div className="text-xs text-muted">
            {member.email ?? (member.phone ? '+' + member.phone : '')}
          </div>
        </div>
        {canManage ? (
          <form action={roleAction} className="flex items-center gap-2">
            <Locale />
            <input type="hidden" name="user" value={member.user_id} />
            <label className="sr-only" htmlFor={`role-${member.user_id}`}>
              {t('people.role')}
            </label>
            <select
              id={`role-${member.user_id}`}
              name="role"
              defaultValue={member.role}
              disabled={rolePending}
              onChange={(e) => e.currentTarget.form?.requestSubmit()}
              className="min-h-11 rounded-lg border border-line bg-surface px-2 text-sm"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`roles.${r}`)}
                </option>
              ))}
            </select>
          </form>
        ) : (
          <span className="text-sm">{t(`roles.${member.role}`)}</span>
        )}
      </div>
      {canManage && !isMe ? (
        <form
          action={rmAction}
          onSubmit={(e) => (confirm ? undefined : (e.preventDefault(), setConfirm(true)))}
        >
          <Locale />
          <input type="hidden" name="user" value={member.user_id} />
          <Button type="submit" variant="danger" disabled={rmPending} className="min-h-9 text-sm">
            {confirm ? t('people.removeConfirm') : t('people.remove')}
          </Button>
        </form>
      ) : null}
      <Message state={roleState.error ? roleState : rmState} />
    </li>
  );
}

export function AcceptInviteForm({ token }: { token: string }) {
  const t = useTranslations('invite');
  const [state, action, pending] = useActionState(acceptInvitation, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Locale />
      <input type="hidden" name="token" value={token} />
      <Message state={state} />
      <Button type="submit" disabled={pending}>
        {t('accept')}
      </Button>
    </form>
  );
}
