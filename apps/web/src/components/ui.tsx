import type { ComponentProps, ReactNode } from 'react';

/** Small component kit in the brand style: plain, calm, large touch targets (44 px). */

export function Card({
  title,
  children,
  className = '',
}: {
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-line bg-surface p-4 ${className}`}>
      {title ? <h2 className="mb-2 font-display text-lg font-bold">{title}</h2> : null}
      {children}
    </section>
  );
}

export function Button({
  variant = 'primary',
  className = '',
  ...p
}: ComponentProps<'button'> & { variant?: 'primary' | 'plain' | 'danger' }) {
  const v =
    variant === 'primary'
      ? 'bg-accent text-accent-ink'
      : variant === 'danger'
        ? 'border border-bad text-bad bg-surface'
        : 'border border-line bg-surface text-ink';
  return (
    <button
      {...p}
      className={`inline-flex min-h-11 items-center justify-center rounded-lg px-4 font-semibold disabled:opacity-60 ${v} ${className}`}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  id,
  ...input
}: ComponentProps<'input'> & { label: string; hint?: string; error?: string; id: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? `${id}-hint` : undefined}
        {...input}
        className="min-h-11 rounded-lg border border-line bg-surface px-3 text-base text-ink aria-[invalid=true]:border-bad"
      />
      {hint || error ? (
        <p id={`${id}-hint`} className={`text-xs ${error ? 'text-bad' : 'text-muted'}`}>
          {error ?? hint}
        </p>
      ) : null}
    </div>
  );
}

export function Select({
  label,
  id,
  children,
  ...p
}: ComponentProps<'select'> & { label: string; id: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <select
        id={id}
        {...p}
        className="min-h-11 rounded-lg border border-line bg-surface px-3 text-base text-ink"
      >
        {children}
      </select>
    </div>
  );
}

export function Alert({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'error' | 'ok';
  children: ReactNode;
}) {
  const c =
    kind === 'error'
      ? 'border-bad text-bad'
      : kind === 'ok'
        ? 'border-good text-good'
        : 'border-line text-ink';
  return (
    <p
      role={kind === 'error' ? 'alert' : 'status'}
      className={`rounded-lg border bg-surface px-3 py-2 text-sm ${c}`}
    >
      {children}
    </p>
  );
}

export function PageTitle({ children, intro }: { children: ReactNode; intro?: ReactNode }) {
  return (
    <header className="mb-2">
      <h1 className="font-display text-2xl font-bold">{children}</h1>
      {intro ? <p className="mt-1 text-sm text-muted">{intro}</p> : null}
    </header>
  );
}
