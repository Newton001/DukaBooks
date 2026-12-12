import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Workspace } from '@/components/books/workspace';
import { Loading } from '@/components/loading';
import type { OrgSettings } from '@/lib/books/assemble';
import { requireOrg } from '@/lib/guard';

export const metadata: Metadata = { title: 'Home' };

/**
 * The books: every module (POS, sales, stock, money, reports...) runs in the browser on the device's
 * own copy of the data, so it keeps working without a signal and syncs when it can. The server
 * renders only who is signed in, the active business and the person's permissions.
 */
async function Body() {
  const s = await requireOrg();
  const o = s.org;
  return (
    <Workspace
      session={{
        orgId: o.id,
        role: s.role ?? 'read_only',
        permissions: [...s.permissions],
        userName: s.name,
        timeZone: o.time_zone,
        org: {
          id: o.id,
          name: o.name,
          kra_pin: o.kra_pin,
          tax_regime: o.tax_regime,
          prices_include_vat: o.prices_include_vat,
          lock_date: o.lock_date,
          settings: (o.settings ?? {}) as OrgSettings,
        },
      }}
    />
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <Body />
    </Suspense>
  );
}
