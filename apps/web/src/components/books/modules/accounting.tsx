'use client';
import { accSum, balanceOf, dc, BASE_ACCOUNTS, type AccountType } from '@duka/ledger';
import { useState } from 'react';
import { saveRecord } from '@/lib/local/sync';
import {
  Box,
  Btn,
  ConfirmBtn,
  Empty,
  Err,
  Fold,
  In,
  Line,
  Muted,
  Pill,
  Row2,
  Seg,
  Sel,
  cents,
  fmt,
  useB,
  useToast,
} from '../kit';
import { useBooks, type Books } from '../provider';
import { useSub } from '../route';
import { DateIn, TxList, newId, useAccName, useSaveTx } from '../shared';

type Sub = 'coa' | 'jnl' | 'pay' | 'lists';
const TYPES: AccountType[] = ['ca', 'fa', 'cl', 'll', 'eq', 'inc', 'cos', 'exp'];
const RANGES: Record<AccountType, [number, number]> = {
  ca: [1300, 1399],
  fa: [1500, 1599],
  cl: [2200, 2299],
  ll: [2500, 2599],
  eq: [3200, 3299],
  inc: [4100, 4199],
  cos: [5200, 5299],
  exp: [6200, 6899],
};

/** Codes already taken: built-in, the user's own accounts and payment accounts. */
function taken(b: Books): Set<string> {
  return new Set([
    ...Object.keys(BASE_ACCOUNTS),
    ...b.book.coa.map((a) => a.code),
    ...b.book.payaccs.map((p) => p.code),
  ]);
}
function freeCode(b: Books, from: number, to: number): string | null {
  const used = taken(b);
  for (let c = from; c <= to; c++) if (!used.has(String(c))) return String(c);
  return null;
}
const usesAcc = (b: Books, code: string) => b.R.J.some((e) => e.lines.some((l) => l.acc === code));

function Coa() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const accName = useAccName();
  const edit = b.can('accounts.manage');
  const [type, setType] = useState<AccountType>('ca');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [dep, setDep] = useState('no');
  const [names, setNames] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const builtIn = Object.keys(BASE_ACCOUNTS).sort();
  return (
    <>
      <Box>
        <Muted>{t('coa.intro')}</Muted>
      </Box>
      <Box title={t('coa.yours')}>
        {!b.book.coa.length ? <Empty>{t('coa.none')}</Empty> : null}
        {b.book.coa
          .slice()
          .sort((a, c) => (a.code < c.code ? -1 : 1))
          .map((a) => {
            const x = accSum(b.R.J, a.code);
            return (
              <div
                key={a.code}
                className="flex flex-col gap-2 border-t border-line py-2 first:border-0"
              >
                <div className="flex items-center justify-between">
                  <b>{a.code}</b>
                  <Pill>
                    {t(`coa.type.${a.type}`)}
                    {a.dep ? ' · ' + t('coa.nonCash') : ''}
                  </Pill>
                </div>
                <Row2>
                  <In
                    id={`an-${a.code}`}
                    label={t('name')}
                    disabled={!edit}
                    maxLength={60}
                    value={names[a.code] ?? a.name}
                    onChange={(e) => setNames((n) => ({ ...n, [a.code]: e.target.value }))}
                  />
                  <span className="self-end text-sm text-muted">
                    {t('coa.balance', { bal: dc(x.dr - x.cr) })}
                  </span>
                </Row2>
                {edit ? (
                  <Row2>
                    <Btn
                      onClick={() => {
                        const n = (names[a.code] ?? a.name).trim();
                        if (!n) return setErr(t('err.name'));
                        void saveRecord(b.orgId, 'account', { id: a.code, ...a, name: n });
                        toast(t('saved'));
                      }}
                    >
                      {t('coa.rename')}
                    </Btn>
                    <ConfirmBtn
                      again={t('tapAgain')}
                      size="md"
                      onConfirm={() => {
                        if (usesAcc(b, a.code)) return setErr(t('coa.hasEntries'));
                        void saveRecord(
                          b.orgId,
                          'account',
                          { id: a.code, ...a },
                          { deleted: true },
                        );
                      }}
                    >
                      {t('delete')}
                    </ConfirmBtn>
                  </Row2>
                ) : null}
              </div>
            );
          })}
        <Err>{err}</Err>
      </Box>
      {edit ? (
        <Box title={t('coa.add')}>
          <Sel
            id="cty"
            label={t('coa.where')}
            value={type}
            onChange={(e) => setType(e.target.value as AccountType)}
            options={TYPES.map((x) => [x, t(`coa.typeLong.${x}`)])}
          />
          <Muted>{t('coa.suggested', { from: RANGES[type][0], to: RANGES[type][1] })}</Muted>
          <Row2>
            <In
              id="cco"
              label={t('coa.code')}
              inputMode="numeric"
              maxLength={4}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <In
              id="cna"
              label={t('coa.name')}
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Row2>
          {type === 'exp' ? (
            <Seg
              name="cdp"
              label={t('coa.depQ')}
              value={dep}
              onChange={setDep}
              options={[
                ['no', t('no')],
                ['yes', t('yes')],
              ]}
            />
          ) : null}
          <Btn
            kind="primary"
            onClick={() => {
              const c = code.trim(),
                n = name.trim();
              if (!/^\d{4}$/.test(c)) return setErr(t('coa.code4'));
              if (taken(b).has(c)) return setErr(t('coa.codeTaken'));
              if (!n) return setErr(t('err.name'));
              setErr('');
              void saveRecord(b.orgId, 'account', {
                id: c,
                code: c,
                name: n.slice(0, 60),
                type,
                ...(type === 'exp' && dep === 'yes' ? { dep: true } : {}),
              });
              setCode('');
              setName('');
              toast(t('coa.added'));
            }}
          >
            {t('coa.addBtn')}
          </Btn>
        </Box>
      ) : null}
      <Fold title={t('coa.builtIn', { n: builtIn.length })}>
        {builtIn.map((k) => (
          <Line key={k}>
            {k} {accName(k)}
          </Line>
        ))}
      </Fold>
    </>
  );
}

function Journal() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const accName = useAccName();
  const { save, busy } = useSaveTx();
  const accs = Object.keys(b.chart.name)
    .filter((k) => !['1100', '1200', '2000'].includes(k))
    .sort();
  const [date, setDate] = useState(b.today);
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<{ acc: string; dr: number; cr: number }[]>([]);
  const [acc, setAcc] = useState(accs[0] ?? '1000');
  const [dr, setDr] = useState('');
  const [cr, setCr] = useState('');
  const [err, setErr] = useState('');
  const D = lines.reduce((a, l) => a + l.dr, 0),
    C = lines.reduce((a, l) => a + l.cr, 0);
  return (
    <>
      <Box>
        <Muted>{t('jnl.intro')}</Muted>
      </Box>
      {b.can('journal.create') ? (
        <Box title={t('jnl.new')}>
          <Row2>
            <DateIn id="jd" label={t('date')} value={date} onChange={setDate} />
            <In
              id="jm"
              label={t('jnl.what')}
              maxLength={80}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
            />
          </Row2>
          {lines.map((l, i) => (
            <Line
              key={i}
              value={
                <span className="flex items-center gap-2">
                  {l.dr ? `Dr ${fmt(l.dr)}` : `Cr ${fmt(l.cr)}`}
                  <Btn
                    size="sm"
                    kind="danger"
                    onClick={() => setLines((x) => x.filter((_, j) => j !== i))}
                  >
                    {t('remove')}
                  </Btn>
                </span>
              }
            >
              {l.acc} {accName(l.acc)}
            </Line>
          ))}
          <Line
            total
            value={
              t('jnl.credits', { amount: fmt(C) }) +
              (D !== C ? ' · ' + t('jnl.offBy', { amount: fmt(Math.abs(D - C)) }) : '')
            }
          >
            {t('jnl.debits', { amount: fmt(D) })}
          </Line>
          <Sel
            id="jac"
            label={t('jnl.account')}
            value={acc}
            onChange={(e) => setAcc(e.target.value)}
            options={accs.map((k) => [k, `${k} ${accName(k)}`])}
          />
          <Row2>
            <In
              id="jdr"
              label={t('jnl.debit')}
              inputMode="decimal"
              value={dr}
              onChange={(e) => setDr(e.target.value)}
            />
            <In
              id="jcr"
              label={t('jnl.credit')}
              inputMode="decimal"
              value={cr}
              onChange={(e) => setCr(e.target.value)}
            />
          </Row2>
          <Btn
            onClick={() => {
              const d = dr === '' ? 0 : cents(dr),
                c = cr === '' ? 0 : cents(cr);
              if (d > 0 === c > 0 || d < 0 || c < 0 || Number.isNaN(d) || Number.isNaN(c))
                return setErr(t('jnl.oneSide'));
              setErr('');
              setLines((x) => [...x, { acc, dr: d, cr: c }]);
              setDr('');
              setCr('');
            }}
          >
            {t('jnl.addLine')}
          </Btn>
          <Err>{err}</Err>
          <Btn
            kind="primary"
            disabled={busy}
            onClick={async () => {
              if (lines.length < 2) return setErr(t('jnl.twoLines'));
              const r = await save(date, {
                type: 'journal',
                ...(memo.trim() ? { memo: memo.trim() } : {}),
                lines,
              });
              if (!r.ok) return setErr(r.error);
              setLines([]);
              setMemo('');
              setErr('');
              toast(t('jnl.posted', { no: r.tx.no || t('pendingNo') }));
            }}
          >
            {t('jnl.post')}
          </Btn>
        </Box>
      ) : null}
      <Box title={t('jnl.recent')}>
        <TxList filter={(x) => x.type === 'journal'} limit={15} />
      </Box>
    </>
  );
}

function PayAccounts() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const edit = b.can('accounts.manage');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  return (
    <Box title={t('pa.title')}>
      <Muted>{t('pa.intro')}</Muted>
      <div>
        {(['1000', '1010', '1020'] as const).map((a) => (
          <Line key={a} value={<b>{fmt(balanceOf(b.R, a))}</b>}>
            {t(`pay.${a === '1000' ? 'cash' : a === '1010' ? 'mpesa' : 'bank'}`)}
          </Line>
        ))}
        {b.book.payaccs.map((p) => {
          const used = b.book.tx.some((x) => (x as { pay?: string }).pay === p.id);
          return (
            <Line
              key={p.id}
              value={
                <span className="flex items-center gap-2">
                  <b>{fmt(balanceOf(b.R, p.code))}</b>
                  {edit && !used ? (
                    <Btn
                      size="sm"
                      kind="danger"
                      onClick={() => void saveRecord(b.orgId, 'payacc', p, { deleted: true })}
                    >
                      {t('remove')}
                    </Btn>
                  ) : null}
                </span>
              }
            >
              {p.name} <span className="text-xs text-muted">{p.code}</span>
            </Line>
          );
        })}
      </div>
      {edit ? (
        <>
          <In
            id="pan"
            label={t('pa.newName')}
            maxLength={30}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Err>{err}</Err>
          <Btn
            kind="primary"
            onClick={() => {
              const n = name.trim();
              if (!n) return setErr(t('err.name'));
              const exists = [
                t('pay.cash'),
                t('pay.mpesa'),
                t('pay.bank'),
                'Cash',
                'M-Pesa',
                'Bank',
                ...b.book.payaccs.map((p) => p.name),
              ].some((x) => x.toLowerCase() === n.toLowerCase());
              if (exists) return setErr(t('pa.exists'));
              const code = freeCode(b, 1021, 1099);
              if (!code) return setErr(t('pa.full'));
              setErr('');
              void saveRecord(b.orgId, 'payacc', {
                id: 'pa' + newId().slice(-6),
                name: n.slice(0, 30),
                code,
              });
              setName('');
              toast(t('pa.added'));
            }}
          >
            {t('pa.add')}
          </Btn>
        </>
      ) : null}
    </Box>
  );
}

function ListCard({
  kind,
  title,
  note,
  items,
  perm,
  placeholder,
}: {
  kind: 'rep' | 'tier' | 'category';
  title: string;
  note: string;
  items: { id: string; name: string }[];
  perm: string;
  placeholder: string;
}) {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const edit = b.can(perm);
  return (
    <Box title={title}>
      <Muted>{note}</Muted>
      <div>
        {items.map((x) => (
          <Line
            key={x.id}
            value={
              edit ? (
                <Btn
                  size="sm"
                  kind="danger"
                  onClick={async () => {
                    await saveRecord(b.orgId, kind, x as { id: string }, { deleted: true });
                    if (kind === 'category') {
                      for (const it of b.book.items.filter((i) => i.cat === x.id))
                        await saveRecord(b.orgId, 'item', { ...it, cat: '' } as unknown as {
                          id: string;
                        });
                      toast(t('lists.catRemoved'));
                    }
                  }}
                >
                  {t('remove')}
                </Btn>
              ) : null
            }
          >
            {x.name}
          </Line>
        ))}
      </div>
      {edit ? (
        <>
          <In
            id={`add-${kind}`}
            label={placeholder}
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Err>{err}</Err>
          <Btn
            kind="primary"
            onClick={async () => {
              const n = name.trim();
              if (!n) return setErr(t('err.name'));
              if (items.some((x) => x.name.toLowerCase() === n.toLowerCase()))
                return setErr(t('lists.exists'));
              const id = newId();
              if (kind === 'category') {
                const ic = freeCode(b, 4100, 4199),
                  cc = freeCode(b, 5200, 5299);
                if (!ic || !cc) return setErr(t('pa.full'));
                await saveRecord(b.orgId, 'account', {
                  id: ic,
                  code: ic,
                  name: `${t('lists.salesOf')}: ${n}`.slice(0, 60),
                  type: 'inc',
                });
                await saveRecord(b.orgId, 'account', {
                  id: cc,
                  code: cc,
                  name: `${t('lists.costOf')}: ${n}`.slice(0, 60),
                  type: 'cos',
                });
                await saveRecord(b.orgId, 'category', {
                  id,
                  name: n.slice(0, 40),
                  inc: ic,
                  cos: cc,
                });
              } else await saveRecord(b.orgId, kind, { id, name: n.slice(0, 40) });
              setErr('');
              setName('');
              toast(t('added'));
            }}
          >
            {t('add')}
          </Btn>
        </>
      ) : null}
    </Box>
  );
}

export function Accounting() {
  const b = useBooks();
  const t = useB();
  const [sub, setSub] = useSub<Sub>('coa');
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.accounting')}</h1>
      <Seg
        name="asub"
        value={sub}
        onChange={setSub}
        options={[
          ['coa', t('acct.coa')],
          ['jnl', t('acct.jnl')],
          ['pay', t('acct.pay')],
          ['lists', t('acct.lists')],
        ]}
      />
      {sub === 'coa' ? <Coa /> : null}
      {sub === 'jnl' ? <Journal /> : null}
      {sub === 'pay' ? (
        <>
          <PayAccounts />
          <ListCard
            kind="rep"
            title={t('lists.reps')}
            note={t('lists.repsNote')}
            items={b.reps}
            perm="locations.manage"
            placeholder={t('lists.repName')}
          />
        </>
      ) : null}
      {sub === 'lists' ? (
        <>
          <ListCard
            kind="tier"
            title={t('lists.tiers')}
            note={t('lists.tiersNote')}
            items={b.tiers}
            perm="items.manage"
            placeholder={t('lists.tierName')}
          />
          <ListCard
            kind="category"
            title={t('lists.cats')}
            note={t('lists.catsNote')}
            items={b.book.cats}
            perm="accounts.manage"
            placeholder={t('lists.catName')}
          />
        </>
      ) : null}
    </>
  );
}
