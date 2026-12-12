'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useActionState, useState } from 'react';
import { Link } from '@/i18n/navigation';
import {
  requestPasswordReset,
  sendPhoneCode,
  signInWithPassword,
  signUp,
  updatePassword,
  verifyPhoneCode,
  type AuthState,
} from '@/lib/actions/auth';
import { displayKePhone } from '@/lib/phone';
import { Alert, Button, Field } from './ui';

function Hidden({ next }: { next?: string | null }) {
  const locale = useLocale();
  return (
    <>
      <input type="hidden" name="locale" value={locale} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
    </>
  );
}

function ErrorLine({ state }: { state: AuthState }) {
  const t = useTranslations();
  if (!state.error) return null;
  return (
    <Alert kind="error">
      {t.has(`auth.${state.error}`) ? t(`auth.${state.error}`) : t('common.somethingWrong')}
    </Alert>
  );
}

export function SignInForm() {
  const t = useTranslations('auth');
  const params = useSearchParams();
  const next = params.get('next');
  const [mode, setMode] = useState<'email' | 'phone'>('email');
  const [emailState, emailAction, emailPending] = useActionState(signInWithPassword, {});
  const [codeState, codeAction, codePending] = useActionState(sendPhoneCode, {});
  const [verifyState, verifyAction, verifyPending] = useActionState(verifyPhoneCode, {});
  const phone = verifyState.phone ?? codeState.phone;
  const codeSent = !!phone && (codeState.info === 'codeSent' || verifyState.info === 'codeSent');

  return (
    <div className="flex flex-col gap-4">
      {params.get('error') === 'link' ? <Alert kind="error">{t('linkInvalid')}</Alert> : null}
      <div
        role="tablist"
        aria-label={t('signInTitle')}
        className="grid grid-cols-2 rounded-lg border border-line p-1"
      >
        {(['email', 'phone'] as const).map((m) => (
          <button
            key={m}
            role="tab"
            type="button"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`min-h-11 rounded-md font-semibold ${mode === m ? 'bg-accent text-accent-ink' : 'text-muted'}`}
          >
            {m === 'email' ? t('withEmail') : t('withPhone')}
          </button>
        ))}
      </div>

      {mode === 'email' ? (
        <form action={emailAction} className="flex flex-col gap-3">
          <Hidden next={next} />
          <Field
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            label={t('email')}
            defaultValue={emailState.email}
          />
          <Field
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            label={t('password')}
          />
          <ErrorLine state={emailState} />
          <Button type="submit" disabled={emailPending}>
            {t('signIn')}
          </Button>
          <Link
            href="/forgot-password"
            className="text-sm text-accent underline-offset-2 hover:underline"
          >
            {t('forgot')}
          </Link>
        </form>
      ) : !codeSent ? (
        <form action={codeAction} className="flex flex-col gap-3">
          <Hidden next={next} />
          <Field
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            label={t('phone')}
            hint={t('phoneHint')}
          />
          <ErrorLine state={codeState} />
          <Button type="submit" disabled={codePending}>
            {t('sendCode')}
          </Button>
        </form>
      ) : (
        <form action={verifyAction} className="flex flex-col gap-3">
          <Hidden next={next} />
          <input type="hidden" name="phone" value={phone} />
          <Alert>{t('codeSent', { phone: displayKePhone(phone) })}</Alert>
          <Field
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            label={t('code')}
          />
          <ErrorLine state={verifyState} />
          <Button type="submit" disabled={verifyPending}>
            {t('verify')}
          </Button>
        </form>
      )}

      <p className="text-sm text-muted">
        {t('noAccount')}{' '}
        <Link
          href={next ? { pathname: '/signup', query: { next } } : '/signup'}
          className="font-semibold text-accent"
        >
          {t('signUp')}
        </Link>
      </p>
    </div>
  );
}

export function SignUpForm() {
  const t = useTranslations('auth');
  const next = useSearchParams().get('next');
  const [state, action, pending] = useActionState(signUp, {});
  if (state.info === 'checkEmail')
    return (
      <Alert kind="ok">
        <b>{t('checkEmail')}.</b> {t('checkEmailBody', { email: state.email ?? '' })}
      </Alert>
    );
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-3">
        <Hidden next={next} />
        <Field id="full_name" name="full_name" autoComplete="name" required label={t('fullName')} />
        <Field
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          label={t('email')}
          defaultValue={state.email}
        />
        <Field
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
          label={t('password')}
          hint={t('passwordHint')}
        />
        <ErrorLine state={state} />
        <Button type="submit" disabled={pending}>
          {t('signUp')}
        </Button>
      </form>
      <p className="text-sm text-muted">
        {t('withPhone')}?{' '}
        <Link href="/login" className="font-semibold text-accent">
          {t('signInTitle')}
        </Link>{' '}
        · {t('haveAccount')}{' '}
        <Link href="/login" className="font-semibold text-accent">
          {t('signIn')}
        </Link>
      </p>
    </div>
  );
}

export function ForgotForm() {
  const t = useTranslations('auth');
  const [state, action, pending] = useActionState(requestPasswordReset, {});
  if (state.info === 'resetSent') return <Alert kind="ok">{t('resetSent')}</Alert>;
  return (
    <form action={action} className="flex flex-col gap-3">
      <Hidden />
      <Field
        id="email"
        name="email"
        type="email"
        autoComplete="email"
        required
        label={t('email')}
        defaultValue={state.email}
      />
      <ErrorLine state={state} />
      <Button type="submit" disabled={pending}>
        {t('resetSend')}
      </Button>
    </form>
  );
}

export function ResetForm() {
  const t = useTranslations('auth');
  const [state, action, pending] = useActionState(updatePassword, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Hidden />
      <Field
        id="password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        required
        label={t('newPassword')}
        hint={t('passwordHint')}
      />
      <ErrorLine state={state} />
      <Button type="submit" disabled={pending}>
        {t('setPassword')}
      </Button>
    </form>
  );
}
