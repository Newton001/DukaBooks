'use client';
import { qf } from '@duka/ledger';
import { useState } from 'react';
import { Link } from '@/i18n/navigation';
import { saveOrgSettings, type OrgPatch } from '@/lib/actions/books';
import { makeBackup, planImport, type ImportPlan } from '@/lib/books/backup';
import { rateOn } from '@/lib/books/protocol';
import { localDb } from '@/lib/local/db';
import { saveRecord, saveTx, syncNow, voidTx } from '@/lib/local/sync';
import { Box, Btn, Err, In, Line, Muted, Row2, Seg, Sel, num, useB, useToast } from '../kit';
import { useBooks } from '../provider';
import { usePayOpts, useWhOpts } from '../shared';

const MODS = [
  'sell',
  'pos',
  'purchases',
  'expenses',
  'stock',
  'reports',
  'contacts',
  'people',
  'payroll',
  'make',
  'notes',
  'money',
] as const;

function useSaveOrg() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    save: async (patch: Omit<OrgPatch, 'org'>, ok = t('saved')): Promise<string | null> => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return t('set.online');
      setBusy(true);
      try {
        const r = await saveOrgSettings({ org: b.orgId, ...patch });
        if ('error' in r) return r.error === 'BAD_PIN' ? t('set.badPin') : t('err.FORBIDDEN');
        await syncNow(b.orgId);
        toast(ok);
        return null;
      } catch {
        return t('set.online');
      } finally {
        setBusy(false);
      }
    },
  };
}

function readLogo(file: File): Promise<{ d: string; w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const im = new Image();
      im.onload = () => {
        const sc = Math.min(1, 360 / im.width, 180 / im.height);
        const w = Math.max(1, Math.round(im.width * sc)),
          h = Math.max(1, Math.round(im.height * sc));
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const cx = cv.getContext('2d')!;
        cx.fillStyle = '#fff';
        cx.fillRect(0, 0, w, h);
        cx.drawImage(im, 0, 0, w, h);
        resolve({ d: cv.toDataURL('image/jpeg', 0.88), w, h });
      };
      im.onerror = reject;
      im.src = String(fr.result);
    };
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}

function Business() {
  const b = useBooks();
  const t = useB();
  const { save, busy } = useSaveOrg();
  const s = b.org.settings ?? {};
  const [f, setF] = useState({
    name: b.org.name,
    phone: s.phone ?? '',
    pin: b.org.kra_pin ?? '',
    address: s.address ?? '',
  });
  const [err, setErr] = useState('');
  return (
    <Box title={t('set.business')}>
      <In
        id="sname"
        label={t('set.name')}
        maxLength={120}
        value={f.name}
        onChange={(e) => setF({ ...f, name: e.target.value })}
      />
      <Row2>
        <In
          id="sphone"
          label={t('phone')}
          inputMode="tel"
          maxLength={20}
          value={f.phone}
          onChange={(e) => setF({ ...f, phone: e.target.value })}
        />
        <In
          id="spin"
          label={t('kraPin')}
          value={f.pin}
          onChange={(e) => setF({ ...f, pin: e.target.value })}
        />
      </Row2>
      <In
        id="saddr"
        label={t('set.address')}
        maxLength={120}
        value={f.address}
        onChange={(e) => setF({ ...f, address: e.target.value })}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor="logofile" className="text-sm font-semibold">
          {t('set.logo')}
        </label>
        {s.logo ? (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={s.logo.d}
              alt={t('set.yourLogo')}
              className="max-h-14 max-w-32 rounded border border-line"
            />
            <Btn size="sm" kind="danger" onClick={() => void save({ settings: { logo: null } })}>
              {t('set.removeLogo')}
            </Btn>
          </div>
        ) : null}
        <input
          id="logofile"
          type="file"
          accept="image/png,image/jpeg"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              const logo = await readLogo(file);
              setErr((await save({ settings: { logo } }, t('set.logoSaved'))) ?? '');
            } catch {
              setErr(t('set.logoBad'));
            }
          }}
        />
        <Muted>{t('set.logoHint')}</Muted>
      </div>
      <Err>{err}</Err>
      <Btn
        kind="primary"
        disabled={busy}
        onClick={async () => {
          if (!f.name.trim()) return setErr(t('err.name'));
          setErr(
            (await save({
              name: f.name.trim(),
              kra_pin: f.pin.replace(/\s/g, ''),
              settings: { phone: f.phone.trim(), address: f.address.trim() },
            })) ?? '',
          );
        }}
      >
        {t('set.saveBusiness')}
      </Btn>
    </Box>
  );
}

function Apps() {
  const b = useBooks();
  const t = useB();
  const { save, busy } = useSaveOrg();
  const off = b.org.settings?.off ?? {};
  return (
    <Box title={t('set.apps')}>
      <Muted>{t('set.appsHint')}</Muted>
      <ul>
        {MODS.map((m) => {
          const on = !off[m];
          return (
            <li
              key={m}
              className="flex items-center justify-between gap-2 border-t border-line py-2 first:border-0"
            >
              <span>
                <b>{t(`set.mod.${m}`)}</b>
                <span className="block text-xs text-muted">{t(`set.modHint.${m}`)}</span>
              </span>
              <Btn
                size="sm"
                kind={on ? 'primary' : 'plain'}
                aria-pressed={on}
                disabled={busy}
                onClick={() => void save({ settings: { off: { ...off, [m]: on } } })}
              >
                {on ? t('set.active') : t('set.inactive')}
              </Btn>
            </li>
          );
        })}
      </ul>
      <Muted>{t('set.alwaysOn')}</Muted>
    </Box>
  );
}

function Defaults() {
  const b = useBooks();
  const t = useB();
  const { save, busy } = useSaveOrg();
  const payOpts = usePayOpts(t('pay.credit'));
  const whOpts = useWhOpts();
  const s = b.org.settings ?? {};
  const [pay, setPay] = useState(s.pay ?? 'cash');
  const [wh, setWh] = useState(s.wh ?? whOpts[0]?.[0] ?? '');
  const [reorder, setReorder] = useState(String(s.reorder ?? 5));
  const [err, setErr] = useState('');
  return (
    <Box title={t('set.defaults')}>
      <Seg name="dpay" label={t('set.defPay')} value={pay} onChange={setPay} options={payOpts} />
      <Sel
        id="dwh"
        label={t('set.defWh')}
        value={wh}
        onChange={(e) => setWh(e.target.value)}
        options={whOpts}
      />
      <In
        id="dreo"
        label={t('set.defReorder')}
        inputMode="decimal"
        value={reorder}
        onChange={(e) => setReorder(e.target.value)}
      />
      <Err>{err}</Err>
      <Btn
        kind="primary"
        disabled={busy}
        onClick={async () => {
          const r = num(reorder);
          if (!(r >= 0)) return setErr(t('err.reorder'));
          setErr((await save({ settings: { pay, wh, reorder: r } })) ?? '');
        }}
      >
        {t('set.saveDefaults')}
      </Btn>
    </Box>
  );
}

function Tax() {
  const b = useBooks();
  const t = useB();
  const { save, busy } = useSaveOrg();
  const s = b.org.settings ?? {};
  const vatStd = rateOn<{ rate: number }>(b.rates, 'VAT_STD', b.today)?.rate;
  const tot = rateOn<{ rate: number }>(b.rates, 'TOT', b.today)?.rate;
  const [mode, setMode] = useState(b.org.tax_regime);
  const [trate, setTrate] = useState(s.totRate != null ? String(s.totRate) : '');
  const [vrate, setVrate] = useState(s.vatRate != null ? String(s.vatRate) : '');
  const [vred, setVred] = useState(s.vatRed != null ? String(s.vatRed) : '');
  const [inc, setInc] = useState(b.org.prices_include_vat ? 'inc' : 'exc');
  const [err, setErr] = useState('');
  const rate = (v: string) => (v.trim() === '' ? null : num(v));
  return (
    <Box title={t('set.tax')}>
      <Seg
        name="tmode"
        label={t('set.whichTax')}
        value={mode}
        onChange={setMode}
        options={[
          ['none', t('set.taxNone')],
          ['tot', t('set.taxTot')],
          ['vat', t('set.taxVat')],
        ]}
      />
      <Row2>
        <In
          id="ttot"
          label={t('set.totRate')}
          inputMode="decimal"
          placeholder={tot != null ? qf(tot) : ''}
          value={trate}
          onChange={(e) => setTrate(e.target.value)}
        />
        <In
          id="tvat"
          label={t('set.vatRate')}
          inputMode="decimal"
          placeholder={vatStd != null ? qf(vatStd) : ''}
          value={vrate}
          onChange={(e) => setVrate(e.target.value)}
        />
      </Row2>
      <In
        id="tvr"
        label={t('set.vatRed')}
        inputMode="decimal"
        placeholder={t('set.vatRedNone')}
        value={vred}
        onChange={(e) => setVred(e.target.value)}
      />
      <Muted>
        {t('set.taxHint', {
          vat: vatStd != null ? qf(vatStd) : '?',
          tot: tot != null ? qf(tot) : '?',
        })}
      </Muted>
      <Seg
        name="pexc"
        label={t('set.priceEntry')}
        value={inc}
        onChange={setInc}
        options={[
          ['inc', t('set.pricesInc')],
          ['exc', t('set.pricesExc')],
        ]}
      />
      <Err>{err}</Err>
      <Btn
        kind="primary"
        disabled={busy}
        onClick={async () => {
          const tr = rate(trate),
            vr = rate(vrate),
            rd = rate(vred);
          if ([tr, vr, rd].some((x) => x != null && !(x >= 0 && x <= 100)))
            return setErr(t('set.badRate'));
          setErr(
            (await save({
              tax_regime: mode,
              prices_include_vat: inc === 'inc',
              settings: { totRate: tr, vatRate: vr, vatRed: rd },
            })) ?? '',
          );
        }}
      >
        {t('set.saveTax')}
      </Btn>
    </Box>
  );
}

function Controls() {
  const b = useBooks();
  const t = useB();
  const { save, busy } = useSaveOrg();
  const s = b.org.settings ?? {};
  const [cuInv, setCuInv] = useState(s.cuInv ? 'yes' : 'no');
  const [cuBill, setCuBill] = useState(s.cuBill ? 'yes' : 'no');
  const [err, setErr] = useState('');
  return (
    <Box title={t('set.controls')}>
      <Seg
        name="cuinv"
        label={t('set.cuInv')}
        value={cuInv}
        onChange={setCuInv}
        options={[
          ['no', t('no')],
          ['yes', t('yes')],
        ]}
      />
      <Seg
        name="cubill"
        label={t('set.cuBill')}
        value={cuBill}
        onChange={setCuBill}
        options={[
          ['no', t('no')],
          ['yes', t('yes')],
        ]}
      />
      <Muted>
        {t('set.lockHint')}{' '}
        <Link href="/settings/period" className="underline">
          {t('set.lockLink')}
        </Link>
      </Muted>
      <Err>{err}</Err>
      <Btn
        kind="primary"
        disabled={busy}
        onClick={async () =>
          setErr(
            (await save({ settings: { cuInv: cuInv === 'yes', cuBill: cuBill === 'yes' } })) ?? '',
          )
        }
      >
        {t('set.saveControls')}
      </Btn>
    </Box>
  );
}

function Data() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const empty = !b.book.tx.length && !b.book.items.length && !b.contacts.length;
  return (
    <Box title={t('set.data')}>
      <Line value={t('set.weighted')}>{t('set.costing')}</Line>
      <Line value="KSh">{t('set.currency')}</Line>
      <Line value={String(b.book.tx.filter((x) => !x.void).length)}>{t('set.entries')}</Line>
      <Line value={String(b.book.tx.filter((x) => x.void).length)}>{t('set.voidedKept')}</Line>
      <Muted>{t('set.dataHint')}</Muted>
      <Btn
        kind="primary"
        onClick={async () => {
          const db = localDb();
          const [recs, txs] = await Promise.all([
            db.rec.where('org').equals(b.orgId).toArray(),
            db.tx.where('org').equals(b.orgId).toArray(),
          ]);
          const bk = makeBackup(
            b.org.name,
            recs,
            txs.filter((x) => !x.rejected),
          );
          const bytes = new TextEncoder().encode(JSON.stringify(bk));
          const url = URL.createObjectURL(new Blob([bytes], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = `DukaBooks_${b.org.name.replace(/[^A-Za-z0-9]+/g, '_')}_${b.today}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
        }}
      >
        {t('set.download')}
      </Btn>
      <div className="flex flex-col gap-1">
        <label htmlFor="restore" className="text-sm font-semibold">
          {t('set.restore')}
        </label>
        <input
          id="restore"
          type="file"
          accept=".json,application/json"
          disabled={!empty}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const p = planImport(await f.text());
            if (!p) return toast(t('set.notBackup'));
            setPlan(p);
          }}
        />
        <Muted>{empty ? t('set.restoreHint') : t('set.restoreEmptyOnly')}</Muted>
      </div>
      {plan ? (
        <div role="status" className="flex flex-col gap-2 rounded-lg bg-soft p-3 text-sm">
          <b>
            {t('set.found', {
              shop: plan.shop,
              items: plan.records.filter((r) => r.kind === 'item').length,
              entries: plan.tx.length,
            })}
          </b>
          {progress ? <span>{progress}</span> : null}
          <Row2>
            <Btn
              kind="primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  let i = 0;
                  for (const r of plan.records) await saveRecord(b.orgId, r.kind, r.data);
                  const voided: string[] = [];
                  for (const x of plan.tx) {
                    const tx = await saveTx(b.orgId, x.date, x.body);
                    if (x.voided) voided.push(tx.id);
                    if (++i % 25 === 0)
                      setProgress(t('set.progress', { n: i, total: plan.tx.length }));
                  }
                  for (const id of voided) await voidTx(b.orgId, id, 'Voided before import');
                  await syncNow(b.orgId);
                  setPlan(null);
                  setProgress('');
                  toast(t('set.restored'));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('set.doRestore')}
            </Btn>
            <Btn onClick={() => setPlan(null)}>{t('cancel')}</Btn>
          </Row2>
        </div>
      ) : null}
    </Box>
  );
}

export function BooksSettings() {
  const t = useB();
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.setup')}</h1>
      <Business />
      <Apps />
      <Defaults />
      <Tax />
      <Controls />
      <Data />
      <Box>
        <Muted>
          <Link href="/settings/people" className="underline">
            {t('set.peopleLink')}
          </Link>{' '}
          ·{' '}
          <Link href="/settings/audit" className="underline">
            {t('set.auditLink')}
          </Link>
        </Muted>
      </Box>
    </>
  );
}
