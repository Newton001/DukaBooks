'use client';
import { fmt, qf, toCents } from '@duka/ledger';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';

/** Parses an amount typed by a person ("1,200.50", "KSh 300") to a number; NaN when it is not one. */
export function num(s: string | number | undefined | null): number {
  if (typeof s === 'number') return s;
  const v = String(s ?? '').replace(/ksh|kes|[\s,]/gi, '');
  if (v === '') return 0;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(v) ? parseFloat(v) : NaN;
}

/** Shillings typed by a person to cents. */
export const cents = (s: string | number | undefined | null) => toCents(num(s));

/** Cents to the value shown in an input (plain shillings, up to 2 decimals). */
export const ksh = (c: number) => qf(c / 100);

export { fmt, qf };

export function useB() {
  return useTranslations('b');
}

/** Turns a check/sync error code and its parameters into a sentence in the user's language. */
export function useErr() {
  const t = useTranslations('b.err');
  return useCallback(
    (code: string, params: Record<string, string | number> = {}) => {
      const p: Record<string, string | number> = { ...params };
      for (const k of ['after', 'limit', 'dr', 'cr', 'amount', 'owed'])
        if (typeof p[k] === 'number') p[k] = fmt(p[k] as number);
      if (typeof p.have === 'number') p.have = qf(p.have);
      return t.has(code) ? t(code, p) : t('UNKNOWN', { code });
    },
    [t],
  );
}

export function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
  name,
}: {
  label?: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  name: string;
}) {
  return (
    <div role="group" aria-label={label ?? name} className="flex flex-col gap-1">
      {label ? <span className="text-sm font-semibold">{label}</span> : null}
      <div className="flex flex-wrap gap-1">
        {options.map(([v, l]) => (
          <button
            key={v}
            type="button"
            aria-pressed={value === v}
            data-seg={name}
            onClick={() => onChange(v)}
            className={`min-h-11 rounded-lg border px-3 text-sm font-semibold ${
              value === v ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface'
            }`}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Stat({
  k,
  v,
  sub,
  warn,
  onClick,
}: {
  k: string;
  v: ReactNode;
  sub?: ReactNode;
  warn?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{k}</div>
      <div className={`font-display text-xl font-bold ${warn ? 'text-bad' : ''}`}>{v}</div>
      {sub ? <div className="text-xs text-muted">{sub}</div> : null}
    </>
  );
  const cls = 'flex flex-col gap-0.5 rounded-xl border border-line bg-surface p-3 text-left';
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} hover:border-accent`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Stats({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{children}</div>;
}

export function Line({
  children,
  value,
  total,
}: {
  children: ReactNode;
  value?: ReactNode;
  total?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-3 border-t border-line py-2 first:border-0 ${
        total ? 'font-bold' : ''
      }`}
    >
      <span className="min-w-0">{children}</span>
      {value != null ? <span className="shrink-0 text-right">{value}</span> : null}
    </div>
  );
}

export function Pill({
  kind = 'plain',
  children,
}: {
  kind?: 'ok' | 'low' | 'out' | 'plain';
  children: ReactNode;
}) {
  const c =
    kind === 'ok'
      ? 'bg-soft text-good'
      : kind === 'low'
        ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200'
        : kind === 'out'
          ? 'bg-red-100 text-bad dark:bg-red-900/30'
          : 'bg-soft text-muted';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${c}`}>{children}</span>;
}

export function Box({
  title,
  children,
  right,
  className = '',
}: {
  title?: ReactNode;
  children: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 ${className}`}
    >
      {title || right ? (
        <div className="flex items-center justify-between gap-2">
          {title ? <h2 className="font-display text-lg font-bold">{title}</h2> : <span />}
          {right}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Fold({
  title,
  children,
  open,
  testId,
}: {
  title: ReactNode;
  children: ReactNode;
  open?: boolean;
  testId?: string;
}) {
  return (
    <details
      open={open}
      data-testid={testId}
      className="group rounded-xl border border-line bg-surface p-4 [&_summary::-webkit-details-marker]:hidden"
    >
      <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between font-display text-lg font-bold">
        {title}
        <span aria-hidden className="text-muted group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </details>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-muted">{children}</p>;
}

export function Err({ children }: { children?: ReactNode }) {
  return (
    <p role="alert" className="min-h-0 text-sm text-bad empty:hidden">
      {children}
    </p>
  );
}

export function Btn({
  kind = 'plain',
  size = 'md',
  className = '',
  ...p
}: ComponentProps<'button'> & {
  kind?: 'primary' | 'plain' | 'danger' | 'link';
  size?: 'sm' | 'md';
}) {
  const k =
    kind === 'primary'
      ? 'bg-accent text-accent-ink border border-accent'
      : kind === 'danger'
        ? 'border border-bad text-bad bg-surface'
        : kind === 'link'
          ? 'text-accent underline'
          : 'border border-line bg-surface text-ink';
  const s = size === 'sm' ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-4';
  return (
    <button
      type="button"
      {...p}
      className={`inline-flex items-center justify-center rounded-lg font-semibold disabled:opacity-50 ${k} ${s} ${className}`}
    />
  );
}

export function In({
  label,
  id,
  hint,
  ...p
}: ComponentProps<'input'> & { label: string; id: string; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        {...p}
        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink"
      />
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function Sel({
  label,
  id,
  options,
  ...p
}: ComponentProps<'select'> & {
  label: string;
  id: string;
  options: readonly (readonly [string, string])[];
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <select
        id={id}
        {...p}
        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink"
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Row2({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>;
}
export function Row3({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{children}</div>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}

// ---------------------------------------------------------------------------------------------
// Toasts and two-tap confirmation
// ---------------------------------------------------------------------------------------------
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [list, setList] = useState<{ id: number; msg: string }[]>([]);
  const push = useCallback((msg: string) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, msg }]);
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 2600);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
        {list.map((x) => (
          <div
            key={x.id}
            role="status"
            className="rounded-lg bg-ink px-4 py-2 text-sm text-surface shadow"
          >
            {x.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** A button that asks for a second tap before acting (the prototype's "Tap again"). */
export function ConfirmBtn({
  onConfirm,
  children,
  again,
  kind = 'danger',
  size = 'sm',
  ...p
}: Omit<ComponentProps<'button'>, 'onClick'> & {
  onConfirm: () => void;
  again: string;
  kind?: 'danger' | 'plain';
  size?: 'sm' | 'md';
}) {
  const [armed, setArmed] = useState(false);
  return (
    <Btn
      {...p}
      kind={kind}
      size={size}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
          setTimeout(() => setArmed(false), 4000);
        }
      }}
    >
      {armed ? again : children}
    </Btn>
  );
}
