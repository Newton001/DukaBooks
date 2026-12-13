'use client';
import type { ReactNode } from 'react';
import { discardRejected, dismissNotice, retryRejected, syncNow } from '@/lib/local/sync';
import { Accounting } from './modules/accounting';
import { Contacts } from './modules/contacts';
import { Employees } from './modules/employees';
import { Expenses } from './modules/expenses';
import { Home } from './modules/home';
import { Make } from './modules/make';
import { Money } from './modules/money';
import { Notes } from './modules/notes';
import { Payroll } from './modules/payroll';
import { Pos } from './modules/pos';
import { Purchases } from './modules/purchases';
import { Reports } from './modules/reports';
import { Sales } from './modules/sales';
import { BooksSettings } from './modules/settings';
import { Stock } from './modules/stock';
import { Btn, ToastHost, useB, useErr } from './kit';
import { BooksProvider, useBooks, type SessionInfo } from './provider';
import { useRoute, visibleIds, type Go, type ModuleId } from './route';

const VIEWS: Record<ModuleId, (go: Go) => ReactNode> = {
  home: (go) => <Home go={go} />,
  pos: () => <Pos />,
  sales: (go) => <Sales go={go} />,
  purchases: () => <Purchases />,
  expenses: () => <Expenses />,
  stock: () => <Stock />,
  reports: () => <Reports />,
  accounting: () => <Accounting />,
  contacts: () => <Contacts />,
  employees: () => <Employees />,
  payroll: () => <Payroll />,
  make: () => <Make />,
  notes: () => <Notes />,
  money: () => <Money />,
  setup: () => <BooksSettings />,
};

function SyncBar() {
  const b = useBooks();
  const t = useB();
  const s = b.sync.status;
  const label =
    s === 'syncing'
      ? t('sync.syncing')
      : s === 'offline'
        ? t('sync.offline')
        : s === 'signed-out'
          ? t('sync.signedOut')
          : s === 'error'
            ? t('sync.error')
            : t('sync.online');
  return (
    <div
      data-testid="sync-bar"
      data-status={s}
      className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted"
    >
      <span>
        <span
          aria-hidden
          className={`mr-1 inline-block size-2 rounded-full ${
            s === 'offline' || s === 'error' || s === 'signed-out' ? 'bg-warn' : 'bg-good'
          }`}
        />
        {label}
        {b.pending ? ` · ${t('sync.pending', { n: b.pending })}` : ''}
      </span>
      <button type="button" className="underline" onClick={() => void syncNow(b.orgId)}>
        {t('sync.now')}
      </button>
    </div>
  );
}

function Notices() {
  const b = useBooks();
  const t = useB();
  const err = useErr();
  if (!b.notices.length && !b.rejected.length && !b.damaged.length) return null;
  return (
    <section aria-label={t('notice.title')} className="flex flex-col gap-2">
      {b.rejected.map((x) => (
        <div
          key={x.id}
          role="alert"
          className="rounded-lg border border-bad bg-surface p-3 text-sm"
        >
          <b>{t('notice.rejected', { no: x.no || t(`tx.${x.type}`) })}</b>{' '}
          {x.rejected ? err(x.rejected.code, x.rejected.params) : null}
          <div className="mt-2 flex gap-2">
            <Btn size="sm" onClick={() => void retryRejected(b.orgId, x.id)}>
              {t('notice.retry')}
            </Btn>
            <Btn size="sm" kind="danger" onClick={() => void discardRejected(b.orgId, x.id)}>
              {t('notice.discard')}
            </Btn>
          </div>
        </div>
      ))}
      {b.notices
        .filter((n) => n.kind !== 'rejected')
        .map((n) => (
          <div
            key={n.id}
            role="status"
            className="flex items-start justify-between gap-2 rounded-lg border border-warn bg-surface p-3 text-sm"
          >
            <span>
              {n.kind === 'conflict'
                ? t('notice.conflict', { what: n.subject })
                : t('notice.refused', { what: n.subject, why: err(n.code ?? 'SERVER') })}
            </span>
            <Btn size="sm" onClick={() => void dismissNotice(b.orgId, n.id)}>
              {t('notice.ok')}
            </Btn>
          </div>
        ))}
      {b.damaged.length ? (
        <p role="status" className="rounded-lg border border-warn bg-surface p-3 text-sm">
          {t('notice.damaged', { n: b.damaged.length })}
        </p>
      ) : null}
    </section>
  );
}

function Nav({ current, go }: { current: ModuleId; go: Go }) {
  const b = useBooks();
  const t = useB();
  return (
    <nav aria-label={t('nav.label')} className="-mx-4 overflow-x-auto px-4">
      <ul className="flex gap-1">
        {visibleIds(b).map((id) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={current === id ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                go(id);
              }}
              className={`inline-flex min-h-10 items-center whitespace-nowrap rounded-lg px-3 text-sm font-semibold ${
                current === id
                  ? 'bg-accent text-accent-ink'
                  : 'text-muted hover:bg-soft hover:text-ink'
              }`}
            >
              {t(`nav.${id}`)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Body() {
  const b = useBooks();
  const t = useB();
  const [route, go] = useRoute();
  if (!b.ready)
    return (
      <p role="status" className="py-10 text-center text-muted">
        {b.sync.status === 'offline' ? t('sync.firstLoadOffline') : t('sync.loading')}
      </p>
    );
  const ids = visibleIds(b);
  const id = ids.includes(route.id) ? route.id : 'home';
  return (
    <>
      <Nav current={id} go={go} />
      <SyncBar />
      <Notices />
      <div key={id} className="flex flex-col gap-4" data-module={id}>
        {VIEWS[id](go)}
      </div>
    </>
  );
}

export function Workspace({ session }: { session: SessionInfo }) {
  return (
    <BooksProvider session={session}>
      <ToastHost>
        <Body />
      </ToastHost>
    </BooksProvider>
  );
}
