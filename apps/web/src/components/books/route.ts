'use client';
import { useEffect, useState } from 'react';

export const MODULE_IDS = [
  'home',
  'pos',
  'sales',
  'purchases',
  'expenses',
  'stock',
  'reports',
  'accounting',
  'contacts',
  'employees',
  'payroll',
  'make',
  'notes',
  'money',
  'setup',
] as const;
export type ModuleId = (typeof MODULE_IDS)[number];
export type Go = (to: ModuleId, sub?: string) => void;

function readHash(): { id: ModuleId; sub?: string } {
  const [id, sub] = (typeof location === 'undefined' ? '' : location.hash.slice(1)).split('/');
  return {
    id: ((MODULE_IDS as readonly string[]).includes(id ?? '') ? id : 'home') as ModuleId,
    sub,
  };
}

const go: Go = (to, sub) => {
  location.hash = sub ? `${to}/${sub}` : to;
  window.scrollTo({ top: 0 });
};

/** Which module is open (from the URL hash, so it works offline and with the back button). */
export function useRoute(): [{ id: ModuleId; sub?: string }, Go] {
  const [r, setR] = useState<{ id: ModuleId; sub?: string }>({ id: 'home' });
  useEffect(() => {
    const on = () => setR(readHash());
    on();
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [r, go];
}

/** The sub-tab inside a module, kept in the URL hash ("#sales/inv"). */
export function useSub<T extends string>(fallback: T): [T, (s: T) => void] {
  const [r] = useRoute();
  return [((r.sub as T) || fallback) as T, (s: T) => go(r.id, s)];
}

/**
 * Who sees each module: the Settings switch that hides it (prototype MODS) and the permissions that
 * show it (any of them). The permission matrix itself lives in the database.
 */
export const MODULE_ACCESS: { id: ModuleId; sw?: string; any?: string[] }[] = [
  { id: 'home' },
  { id: 'pos', sw: 'pos', any: ['sales.create', 'pos.shift'] },
  {
    id: 'sales',
    sw: 'sell',
    any: ['sales.create', 'receipts.create', 'sales.credit', 'reports.view'],
  },
  { id: 'purchases', sw: 'purchases', any: ['purchases.create', 'payments.create'] },
  { id: 'expenses', sw: 'expenses', any: ['expenses.create'] },
  { id: 'stock', sw: 'stock' },
  { id: 'reports', sw: 'reports', any: ['reports.view', 'reports.financial'] },
  {
    id: 'accounting',
    sw: 'reports',
    any: [
      'journal.create',
      'accounts.manage',
      'reports.financial',
      'items.manage',
      'locations.manage',
    ],
  },
  { id: 'contacts', sw: 'contacts' },
  { id: 'employees', sw: 'people', any: ['employees.manage', 'payroll.run'] },
  { id: 'payroll', sw: 'payroll', any: ['payroll.run', 'payments.create'] },
  { id: 'make', sw: 'make', any: ['production.create', 'reports.view'] },
  { id: 'notes', sw: 'notes' },
  { id: 'money', sw: 'money' },
  { id: 'setup', any: ['settings.manage'] },
];

export function visibleIds(b: {
  can: (p: string) => boolean;
  on: (m: string) => boolean;
}): ModuleId[] {
  return MODULE_ACCESS.filter(
    (m) => (!m.sw || b.on(m.sw)) && (!m.any || m.any.some((p) => b.can(p))),
  ).map((m) => m.id);
}
