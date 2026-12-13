'use client';
import type { Contact } from '@duka/ledger';
import { useMemo, useState } from 'react';
import { saveRecord } from '@/lib/local/sync';
import {
  Box,
  Btn,
  ConfirmBtn,
  Empty,
  Err,
  Fold,
  In,
  Muted,
  Pill,
  Row2,
  Row3,
  Seg,
  Sel,
  cents,
  fmt,
  num,
  useB,
  useToast,
} from '../kit';
import { useBooks, type Books } from '../provider';
import { useRoute } from '../route';
import { DateIn, NameIn, contactByName, newId, useSaveTx } from '../shared';
import { presetReport } from './reports';

interface Entry {
  name: string;
  c: Contact | null;
  role: Contact['role'];
  owes: number;
  owed: number;
}

/** Saved contacts plus everyone the business has sold to or bought from (prototype contactList). */
function contactList(b: Books): Entry[] {
  const m = new Map<string, Entry>();
  for (const c of b.contacts) m.set(c.name, { name: c.name, c, role: c.role, owes: 0, owed: 0 });
  for (const x of b.book.tx) {
    if (x.void) continue;
    if ((x.type === 'sale' && x.customer && x.customer !== 'Walk-in') || x.type === 'receipt') {
      const n = x.customer!;
      if (!m.has(n)) m.set(n, { name: n, c: null, role: 'customer', owes: 0, owed: 0 });
    }
    if ((x.type === 'purchase' && x.supplier) || x.type === 'supplierpay') {
      const n = x.supplier!;
      if (!m.has(n)) m.set(n, { name: n, c: null, role: 'supplier', owes: 0, owed: 0 });
    }
  }
  return [...m.values()]
    .map((e) => ({
      ...e,
      owes: Math.max(0, b.R.deb[e.name] ?? 0),
      owed: Math.max(0, b.R.cred[e.name] ?? 0),
    }))
    .sort((a, c) => a.name.localeCompare(c.name));
}

function ContactRow({ e }: { e: Entry }) {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const [, go] = useRoute();
  const c = e.c;
  const edit = b.can('contacts.manage');
  const [f, setF] = useState({
    phone: c?.phone ?? '',
    pin: c?.pin ?? '',
    email: c?.email ?? '',
    limit: c ? String(c.limit / 100) : '',
    terms: c ? String(c.terms) : '',
    tier: c?.tier ?? '',
    role: c?.role ?? e.role,
    ic: c?.ic ? 'yes' : 'no',
  });
  const [err, setErr] = useState('');
  const tierName = c?.tier ? b.tiers.find((x) => x.id === c.tier)?.name : '';
  return (
    <details className="border-t border-line py-2 first:border-0" data-testid="contact">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2">
        <span>
          {e.name} <span className="text-xs text-muted">{t(`contacts.role.${e.role}`)}</span>
        </span>
        {e.owes >= 1 ? (
          <Pill kind="low">{t('contacts.owes', { amount: fmt(e.owes) })}</Pill>
        ) : e.owed >= 1 ? (
          <Pill>{t('contacts.weOwe', { amount: fmt(e.owed) })}</Pill>
        ) : null}
      </summary>
      <div className="mt-2 flex flex-col gap-3">
        <Muted>
          {[
            c?.phone,
            c?.pin ? 'PIN ' + c.pin : '',
            c && c.limit > 0 ? t('contacts.limitIs', { amount: fmt(c.limit) }) : '',
            c?.terms ? t('contacts.termsIs', { n: c.terms }) : '',
            tierName ? t('contacts.tierIs', { tier: tierName }) : '',
            c?.ic ? t('contacts.group') : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </Muted>
        {edit ? (
          <>
            <Row3>
              <In
                id={`cp-${e.name}`}
                label={t('phone')}
                inputMode="tel"
                value={f.phone}
                onChange={(x) => setF({ ...f, phone: x.target.value })}
              />
              <In
                id={`ck-${e.name}`}
                label={t('kraPin')}
                value={f.pin}
                onChange={(x) => setF({ ...f, pin: x.target.value })}
              />
              <In
                id={`ce-${e.name}`}
                label={t('email')}
                type="email"
                value={f.email}
                onChange={(x) => setF({ ...f, email: x.target.value })}
              />
            </Row3>
            <Row3>
              <In
                id={`cl-${e.name}`}
                label={t('contacts.limit')}
                inputMode="decimal"
                placeholder={t('contacts.limitNone')}
                value={f.limit}
                onChange={(x) => setF({ ...f, limit: x.target.value })}
              />
              <In
                id={`ct-${e.name}`}
                label={t('contacts.terms')}
                inputMode="numeric"
                value={f.terms}
                onChange={(x) => setF({ ...f, terms: x.target.value })}
              />
              {b.tiers.length ? (
                <Sel
                  id={`cti-${e.name}`}
                  label={t('priceList')}
                  value={f.tier}
                  onChange={(x) => setF({ ...f, tier: x.target.value })}
                  options={[
                    ['', t('standard')],
                    ...b.tiers.map((x) => [x.id, x.name] as [string, string]),
                  ]}
                />
              ) : null}
            </Row3>
            <Row2>
              <Seg
                name={`cr-${e.name}`}
                label={t('contacts.roleLabel')}
                value={f.role}
                onChange={(v) => setF({ ...f, role: v })}
                options={[
                  ['customer', t('contacts.role.customer')],
                  ['supplier', t('contacts.role.supplier')],
                  ['both', t('contacts.role.both')],
                ]}
              />
              <Seg
                name={`ci-${e.name}`}
                label={t('contacts.intercompany')}
                value={f.ic}
                onChange={(v) => setF({ ...f, ic: v })}
                options={[
                  ['no', t('no')],
                  ['yes', t('yes')],
                ]}
              />
            </Row2>
            <Err>{err}</Err>
            <div className="flex flex-wrap gap-2">
              <Btn
                onClick={() => {
                  const limit = f.limit === '' ? 0 : cents(f.limit);
                  const terms = f.terms === '' ? 0 : Math.round(num(f.terms));
                  if (!(limit >= 0) || !(terms >= 0 && terms <= 365))
                    return setErr(t('err.numbers'));
                  setErr('');
                  void saveRecord(b.orgId, 'contact', {
                    id: c?.id ?? newId(),
                    name: e.name.slice(0, 60),
                    phone: f.phone.trim(),
                    pin: f.pin.trim().toUpperCase().slice(0, 11),
                    email: f.email.trim(),
                    role: f.role,
                    limit,
                    terms,
                    tier: f.tier,
                    ic: f.ic === 'yes',
                  });
                  toast(t('saved'));
                }}
              >
                {c ? t('save') : t('contacts.saveDetails')}
              </Btn>
              {c ? (
                <ConfirmBtn
                  again={t('tapAgain')}
                  onConfirm={() =>
                    void saveRecord(b.orgId, 'contact', c, { deleted: true }).then(() =>
                      toast(t('contacts.removed')),
                    )
                  }
                >
                  {t('remove')}
                </ConfirmBtn>
              ) : null}
            </div>
          </>
        ) : null}
        {b.can('reports.view') || b.can('reports.financial') ? (
          <Btn
            size="sm"
            onClick={() => {
              presetReport({
                id: 'pt',
                partner: (e.role === 'supplier' ? 's|' : 'c|') + e.name,
                from: '2000-01-01',
              });
              go('reports', 'pt');
            }}
          >
            {t('contacts.ledger')}
          </Btn>
        ) : null}
      </div>
    </details>
  );
}

function AddContact() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const [f, setF] = useState({
    name: '',
    phone: '',
    role: 'customer' as Contact['role'],
    pin: '',
    limit: '',
    terms: '',
    tier: '',
    ic: 'no',
  });
  const [err, setErr] = useState('');
  return (
    <Fold title={t('contacts.add')}>
      <Row2>
        <In
          id="ctn"
          label={t('name')}
          maxLength={60}
          value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value })}
        />
        <In
          id="ctp"
          label={t('phone')}
          inputMode="tel"
          value={f.phone}
          onChange={(e) => setF({ ...f, phone: e.target.value })}
        />
      </Row2>
      <Seg
        name="ctr"
        label={t('contacts.roleLabel')}
        value={f.role}
        onChange={(v) => setF({ ...f, role: v })}
        options={[
          ['customer', t('contacts.role.customer')],
          ['supplier', t('contacts.role.supplier')],
          ['both', t('contacts.role.both')],
        ]}
      />
      <Row3>
        <In
          id="ctk"
          label={t('kraPin')}
          value={f.pin}
          onChange={(e) => setF({ ...f, pin: e.target.value })}
        />
        <In
          id="ctl"
          label={t('contacts.limit')}
          inputMode="decimal"
          placeholder={t('contacts.limitNone')}
          value={f.limit}
          onChange={(e) => setF({ ...f, limit: e.target.value })}
        />
        <In
          id="ctt"
          label={t('contacts.terms')}
          inputMode="numeric"
          value={f.terms}
          onChange={(e) => setF({ ...f, terms: e.target.value })}
        />
      </Row3>
      {b.tiers.length ? (
        <Sel
          id="ctti"
          label={t('contacts.tierFor')}
          value={f.tier}
          onChange={(e) => setF({ ...f, tier: e.target.value })}
          options={[['', t('standard')], ...b.tiers.map((x) => [x.id, x.name] as [string, string])]}
        />
      ) : null}
      <Seg
        name="ctic"
        label={t('contacts.intercompany')}
        value={f.ic}
        onChange={(v) => setF({ ...f, ic: v })}
        options={[
          ['no', t('no')],
          ['yes', t('yes')],
        ]}
      />
      <Err>{err}</Err>
      <Btn
        kind="primary"
        onClick={() => {
          const n = f.name.trim();
          if (!n) return setErr(t('err.name'));
          if (contactByName(b, n)) return setErr(t('err.contactExists'));
          const limit = f.limit === '' ? 0 : cents(f.limit);
          const terms = f.terms === '' ? 0 : Math.round(num(f.terms));
          if (!(limit >= 0) || !(terms >= 0 && terms <= 365)) return setErr(t('err.numbers'));
          setErr('');
          void saveRecord(b.orgId, 'contact', {
            id: newId(),
            name: n.slice(0, 60),
            phone: f.phone.trim(),
            pin: f.pin.trim().toUpperCase().slice(0, 11),
            role: f.role,
            limit,
            terms,
            tier: f.tier,
            ic: f.ic === 'yes',
          });
          setF({ ...f, name: '', phone: '', pin: '', limit: '', terms: '' });
          toast(t('contacts.added'));
        }}
      >
        {t('contacts.add')}
      </Btn>
    </Fold>
  );
}

/** Balances owed on the day the books start, against opening equity (prototype openBalCard). */
function OpeningBalances() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save } = useSaveTx();
  const names = useMemo(() => b.contacts.map((c) => c.name), [b.contacts]);
  const [party, setParty] = useState<'customer' | 'supplier'>('customer');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(b.today);
  const [bulk, setBulk] = useState('');
  const [party2, setParty2] = useState<'customer' | 'supplier'>('customer');
  const [e1, setE1] = useState('');
  const [e2, setE2] = useState('');
  if (!b.can('journal.create')) return null;
  const ensure = async (n: string, role: 'customer' | 'supplier') => {
    const c = contactByName(b, n);
    if (!c)
      await saveRecord(b.orgId, 'contact', {
        id: newId(),
        name: n.slice(0, 60),
        phone: '',
        pin: '',
        role,
        limit: 0,
        terms: 0,
      });
    else if (c.role !== role && c.role !== 'both' && b.can('contacts.manage'))
      await saveRecord(b.orgId, 'contact', { ...c, role: 'both' });
  };
  return (
    <Fold title={t('ob.title')}>
      <Muted>{t('ob.intro')}</Muted>
      <Seg
        name="obp"
        label={t('ob.who')}
        value={party}
        onChange={setParty}
        options={[
          ['customer', t('ob.custOwes')],
          ['supplier', t('ob.weOweSup')],
        ]}
      />
      <NameIn id="obn" label={t('name')} value={name} names={names} onChange={setName} />
      <Row2>
        <In
          id="oba"
          label={t('amount')}
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <DateIn id="obd" label={t('ob.asAt')} value={date} onChange={setDate} />
      </Row2>
      <Err>{e1}</Err>
      <Btn
        kind="primary"
        onClick={async () => {
          const n = name.trim(),
            a = cents(amount);
          if (!n) return setE1(t('err.name'));
          if (!(a > 0)) return setE1(t('err.amount'));
          if (b.can('contacts.manage')) await ensure(n, party);
          const r = await save(date, { type: 'openbal', party, name: n, amount: a });
          if (!r.ok) return setE1(r.error);
          setE1('');
          setName('');
          setAmount('');
          toast(t('ob.saved'));
        }}
      >
        {t('ob.save')}
      </Btn>
      <label htmlFor="obt" className="text-sm font-semibold">
        {t('ob.paste')}
      </label>
      <textarea
        id="obt"
        rows={5}
        placeholder={'Kamau Wines, 125000\nNjeri Bar, 48200'}
        value={bulk}
        onChange={(e) => setBulk(e.target.value)}
        className="rounded-lg border border-line bg-surface p-3"
      />
      <Seg
        name="obp2"
        label={t('ob.theseAre')}
        value={party2}
        onChange={setParty2}
        options={[
          ['customer', t('ob.custs')],
          ['supplier', t('ob.sups')],
        ]}
      />
      <Err>{e2}</Err>
      <Btn
        kind="primary"
        onClick={async () => {
          const ok: [string, number][] = [];
          const lines = bulk.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const ln = lines[i]!.trim();
            if (!ln) continue;
            const m = ln.match(/^(.+?)[,\t;]\s*(-?[\d,]+(?:\.\d+)?)\s*$/);
            if (!m) return setE2(t('ob.badLine', { n: i + 1, line: ln.slice(0, 40) }));
            const a = parseFloat(m[2]!.replace(/,/g, ''));
            if (!(a > 0)) return setE2(t('ob.needAmount', { n: i + 1 }));
            ok.push([m[1]!.trim(), Math.round(a * 100)]);
          }
          if (!ok.length) return setE2(t('ob.pasteOne'));
          for (const [n, a] of ok) {
            if (b.can('contacts.manage')) await ensure(n, party2);
            const r = await save(date, { type: 'openbal', party: party2, name: n, amount: a });
            if (!r.ok) return setE2(r.error);
          }
          setE2('');
          setBulk('');
          toast(t('ob.savedMany', { n: ok.length }));
        }}
      >
        {t('ob.saveAll')}
      </Btn>
    </Fold>
  );
}

export function Contacts() {
  const b = useBooks();
  const t = useB();
  const [q, setQ] = useState('');
  const list = contactList(b).filter(
    (e) => !q || e.name.toLowerCase().includes(q.toLowerCase()) || (e.c?.phone ?? '').includes(q),
  );
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.contacts')}</h1>
      <Box>
        <In
          id="cq"
          type="search"
          label={t('search')}
          placeholder={t('contacts.searchHint')}
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </Box>
      <Box>
        {!list.length ? <Empty>{t('contacts.none')}</Empty> : null}
        <div>
          {list.map((e) => (
            <ContactRow
              key={e.name + (e.c ? (b.versions.get('contact:' + e.c.id) ?? 0) : 'x')}
              e={e}
            />
          ))}
        </div>
      </Box>
      {b.can('contacts.manage') ? <AddContact /> : null}
      <OpeningBalances />
    </>
  );
}
