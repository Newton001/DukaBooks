'use client';
import { accSum, n2, REPORTS, usedAccounts, type Report, type ReportId } from '@duka/ledger';
import { useState } from 'react';
import { download, makePdf } from '@/lib/files/pdf';
import { makeXlsx, type Sheet } from '@/lib/files/xlsx';
import { bizLine, brandOf, report } from '../docs';
import { Box, Btn, Muted, Row2, Sel, useB, useToast } from '../kit';
import { useBooks, type Books } from '../provider';
import { useSub } from '../route';
import { useAccName, useWhOpts } from '../shared';

const RANGE: ReportId[] = [
  'srep',
  'vanr',
  'etag',
  'pl',
  'exp',
  'gl',
  'cus',
  'sales',
  'prod',
  'purch',
  'tax',
  'pt',
  'sl',
  'payr',
  'mfg',
  'ratios',
  'cf',
  'audit',
];
const AS_AT: ReportId[] = ['bs', 'tb', 'ar', 'ap'];
/** Operational reports anyone with reports.view may see; the rest need reports.financial. */
const OPERATIONAL: ReportId[] = [
  'srep',
  'empl',
  'vanr',
  'sales',
  'prod',
  'cus',
  'purch',
  'sl',
  'inv',
  'wh',
  'mfg',
  'etag',
  'exp',
];

let preset: { id?: ReportId; partner?: string; from?: string } | null = null;
/** Opens the Reports screen on a report with filters (for example a contact's ledger). */
export function presetReport(p: { id: ReportId; partner?: string; from?: string }) {
  preset = p;
}
function takePreset() {
  const p = preset;
  preset = null;
  return p;
}

function allowed(b: Books): ReportId[] {
  return REPORTS.map((r) => r[0]).filter(
    (id) => b.can('reports.financial') || (b.can('reports.view') && OPERATIONAL.includes(id)),
  );
}

function partnerOpts(b: Books, t: ReturnType<typeof useB>): [string, string][] {
  const o: [string, string][] = [['all', t('rep.allPartners')]];
  const cs = new Set<string>();
  const ss = new Set<string>();
  for (const x of b.book.tx) {
    if (x.void) continue;
    if ((x.type === 'sale' || x.type === 'creditnote') && x.customer && x.customer !== 'Walk-in')
      cs.add(x.customer);
    if (x.type === 'receipt') cs.add(x.customer);
    if (x.type === 'openbal') (x.party === 'customer' ? cs : ss).add(x.name);
    if (x.type === 'purchase' && x.supplier) ss.add(x.supplier);
    if (x.type === 'supplierpay') ss.add(x.supplier);
  }
  for (const c of [...cs].sort()) o.push(['c|' + c, t('rep.customerX', { name: c })]);
  for (const s of [...ss].sort()) o.push(['s|' + s, t('rep.supplierX', { name: s })]);
  return o;
}

function ReportTable({ rep }: { rep: Report }) {
  const notes = rep.rows.filter((r) => r.k === 'n');
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="report-table">
          <thead>
            <tr className="bg-accent text-accent-ink">
              {rep.cols.map((c, i) => (
                <th key={i} className={`px-2 py-1 ${c.a === 'l' ? 'text-left' : 'text-right'}`}>
                  {c.t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rep.rows.map((r, i) =>
              r.k === 'n' ? null : r.k === 'h' ? (
                <tr key={i} className="bg-soft font-semibold">
                  <td colSpan={rep.cols.length} className="px-2 py-1">
                    {r.c[0]}
                  </td>
                </tr>
              ) : (
                <tr
                  key={i}
                  className={`border-t border-line ${r.k === 't' || r.k === 'b' ? 'font-bold' : ''}`}
                >
                  {r.c.map((x, j) => (
                    <td
                      key={j}
                      className={`px-2 py-1 ${rep.cols[j]?.a === 'l' ? 'text-left' : 'text-right'}`}
                    >
                      {x}
                    </td>
                  ))}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {notes.map((n, i) => (
        <p key={i} className="text-xs text-muted">
          {n.c[0]}
        </p>
      ))}
    </>
  );
}

export function Reports() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const accName = useAccName();
  const whOpts = useWhOpts();
  const ids = allowed(b);
  const [init] = useState(takePreset);
  const [sub, setSub] = useSub<string>(init?.id ?? 'pl');
  const id = (ids.includes(sub as ReportId) ? sub : ids[0]) as ReportId;
  const ms = b.today.slice(0, 8) + '01';
  const [from, setFrom] = useState(init?.from ?? ms);
  const [to, setTo] = useState(b.today);
  const [acc, setAcc] = useState('all');
  const [partner, setPartner] = useState(init?.partner ?? 'all');
  const [sitem, setSitem] = useState('all');
  const [swh, setSwh] = useState('all');
  const [copy, setCopy] = useState(false);
  if (!ids.length)
    return (
      <Box>
        <Muted>{t('noPermission')}</Muted>
      </Box>
    );
  const name = (r: ReportId) => t(`rep.name.${r}`);
  const payr = b.rates.find((r) => r.code === 'PAYE_BANDS');
  const opts = { acc, partner, sitem, swh, ...(payr ? { statutoryAsOf: payr.verified_on } : {}) };
  const run = (r: ReportId) => report(b, r, from, to, opts as Record<string, string>);
  const rep = run(id);
  const brand = brandOf(b);
  const sheet = (r: ReportId): Sheet => {
    const d = r === id ? rep : run(r);
    return {
      name: name(r),
      title: name(r),
      sub: d.sub,
      extra: bizLine(b),
      shop: b.org.name,
      pinline: [
        brand.pin ? 'KRA PIN: ' + brand.pin : '',
        brand.address,
        brand.phone ? 'Tel ' + brand.phone : '',
      ]
        .filter(Boolean)
        .join('  |  '),
      cols: d.cols,
      rows: d.rows,
    };
  };
  const fname = (ext: string, r: string = id) =>
    `DukaBooks_${b.org.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'shop'}_${r}_${to}.${ext}`;
  const invDiff =
    id === 'inv' && rep.total != null ? rep.total - ((x) => x.dr - x.cr)(accSum(b.R.J, '1200')) : 0;
  const tsv = [
    rep.cols.map((c) => c.t).join('\t'),
    ...rep.rows.map((r) => (r.k === 'h' || r.k === 'n' ? r.c[0] : r.c.join('\t'))),
  ].join('\n');
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.reports')}</h1>
      <Box>
        <Sel
          id="rep"
          label={t('rep.report')}
          value={id}
          onChange={(e) => setSub(e.target.value)}
          options={ids.map((r) => [r, name(r)])}
        />
        {RANGE.includes(id) ? (
          <>
            <Row2>
              <In2 id="from" label={t('from')} value={from} onChange={setFrom} />
              <In2 id="to" label={t('to')} value={to} onChange={setTo} />
            </Row2>
            <div className="flex flex-wrap gap-2">
              <Btn
                size="sm"
                onClick={() => {
                  setFrom(b.today);
                  setTo(b.today);
                }}
              >
                {t('rep.today')}
              </Btn>
              <Btn
                size="sm"
                onClick={() => {
                  setFrom(ms);
                  setTo(b.today);
                }}
              >
                {t('rep.month')}
              </Btn>
              <Btn
                size="sm"
                onClick={() => {
                  setFrom('2000-01-01');
                  setTo(b.today);
                }}
              >
                {t('rep.allTime')}
              </Btn>
            </div>
          </>
        ) : null}
        {AS_AT.includes(id) ? (
          <In2 id="to" label={t('rep.asAt')} value={to} onChange={setTo} />
        ) : null}
        {id === 'gl' ? (
          <Sel
            id="acc"
            label={t('jnl.account')}
            value={acc}
            onChange={(e) => setAcc(e.target.value)}
            options={[
              ['all', t('rep.allAccounts')],
              ...usedAccounts(b.R.J).map((a) => [a, `${a} ${accName(a)}`] as [string, string]),
            ]}
          />
        ) : null}
        {id === 'pt' ? (
          <Sel
            id="partner"
            label={t('rep.partner')}
            value={partner}
            onChange={(e) => setPartner(e.target.value)}
            options={partnerOpts(b, t)}
          />
        ) : null}
        {id === 'sl' ? (
          <Row2>
            <Sel
              id="sitem"
              label={t('product')}
              value={sitem}
              onChange={(e) => setSitem(e.target.value)}
              options={[
                ['all', t('rep.allProducts')],
                ...b.book.items.map((i) => [i.id, i.name] as [string, string]),
              ]}
            />
            <Sel
              id="swh"
              label={t('location')}
              value={swh}
              onChange={(e) => setSwh(e.target.value)}
              options={[['all', t('rep.allLocations')], ...whOpts]}
            />
          </Row2>
        ) : null}
      </Box>
      <Box>
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL logo */}
          {brand.logo ? <img src={brand.logo.d} alt="" className="max-h-12 max-w-28" /> : null}
          <div>
            <div className="font-display text-lg font-bold">{b.org.name}</div>
            <div className="text-sm">
              {brand.pin ? (
                <b>KRA PIN: {brand.pin}</b>
              ) : (
                <span className="text-muted">{t('rep.addPin')}</span>
              )}
            </div>
            {brand.address || brand.phone ? (
              <div className="text-xs text-muted">
                {[brand.address, brand.phone ? 'Tel ' + brand.phone : '']
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-lg font-bold">{name(id)}</h2>
          <span className="text-xs text-muted">{rep.sub}</span>
        </div>
        <ReportTable rep={rep} />
        {rep.diff != null ? (
          <p
            className={`text-sm ${Math.abs(rep.diff) < 100 ? 'text-good' : 'text-bad'}`}
            data-testid="balance-check"
          >
            {Math.abs(rep.diff) < 100
              ? t('rep.balanced')
              : t('rep.outBy', { amount: n2(rep.diff / 100) })}
          </p>
        ) : null}
        {Math.abs(invDiff) >= 100 ? (
          <p className="text-sm text-warn">{t('rep.invDiff', { amount: n2(invDiff / 100) })}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Btn
            kind="primary"
            onClick={() =>
              download(
                fname('xlsx'),
                makeXlsx([sheet(id)]),
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              )
            }
          >
            {t('rep.excel')}
          </Btn>
          <Btn
            kind="primary"
            onClick={() =>
              download(
                fname('pdf'),
                makePdf(
                  {
                    title: name(id),
                    sub: rep.sub,
                    extra: bizLine(b),
                    cols: rep.cols,
                    rows: rep.rows,
                  },
                  brand,
                ),
                'application/pdf',
              )
            }
          >
            {t('rep.pdf')}
          </Btn>
          <Btn
            onClick={() => {
              download(
                fname('xlsx', 'all'),
                makeXlsx(ids.map(sheet)),
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              );
              toast(t('rep.allSaved'));
            }}
          >
            {t('rep.excelAll')}
          </Btn>
          <Btn kind="link" onClick={() => setCopy((c) => !c)}>
            {t('rep.copy')}
          </Btn>
        </div>
        {copy ? (
          <>
            <label htmlFor="copyta" className="text-sm font-semibold">
              {t('rep.copyHint')}
            </label>
            <textarea
              id="copyta"
              rows={6}
              readOnly
              value={tsv}
              className="rounded-lg border border-line bg-surface p-2 font-mono text-xs"
            />
          </>
        ) : null}
        <Muted>{t('rep.englishNote')}</Muted>
      </Box>
    </>
  );
}

function In2({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 rounded-lg border border-line bg-surface px-3"
      />
    </div>
  );
}
