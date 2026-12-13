'use client';
import type { Employee } from '@duka/ledger';
import { useState } from 'react';
import { saveRecord } from '@/lib/local/sync';
import {
  Box,
  Btn,
  Empty,
  Err,
  Fold,
  In,
  Muted,
  Pill,
  Row2,
  Row3,
  Stat,
  Stats,
  cents,
  fmt,
  ksh,
  useB,
  useToast,
} from '../kit';
import { useBooks } from '../provider';
import { newId } from '../shared';

function EmpRow({ e }: { e: Employee }) {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const edit = b.can('employees.manage');
  const [f, setF] = useState({
    name: e.name,
    title: e.title ?? '',
    gross: ksh(e.gross),
    allow: ksh(e.allow),
    phone: e.phone ?? '',
    pin: e.pin ?? '',
    idno: e.idno ?? '',
    nssf: e.nssf ?? '',
    sha: e.sha ?? '',
  });
  const [err, setErr] = useState('');
  const k = (x: keyof typeof f) => ({
    value: f[x],
    onChange: (ev: { target: { value: string } }) => setF({ ...f, [x]: ev.target.value }),
  });
  return (
    <details className="border-t border-line py-2 first:border-0" data-testid="employee">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2">
        <span>
          {e.name} <span className="text-xs text-muted">{e.title}</span>
        </span>
        {e.active === false ? (
          <Pill kind="out">{t('emp.left')}</Pill>
        ) : (
          <b>{fmt(e.gross + e.allow)}</b>
        )}
      </summary>
      {edit ? (
        <div className="mt-2 flex flex-col gap-3">
          <Row2>
            <In id={`en-${e.id}`} label={t('name')} maxLength={60} {...k('name')} />
            <In id={`et-${e.id}`} label={t('emp.title')} maxLength={40} {...k('title')} />
          </Row2>
          <Row2>
            <In id={`eg-${e.id}`} label={t('emp.basic')} inputMode="decimal" {...k('gross')} />
            <In id={`ea-${e.id}`} label={t('emp.allow')} inputMode="decimal" {...k('allow')} />
          </Row2>
          <Row2>
            <In id={`ep-${e.id}`} label={t('emp.phone')} inputMode="tel" {...k('phone')} />
            <In id={`ek-${e.id}`} label={t('kraPin')} {...k('pin')} />
          </Row2>
          <Row3>
            <In id={`ei-${e.id}`} label={t('emp.idno')} {...k('idno')} />
            <In id={`es-${e.id}`} label={t('emp.nssf')} {...k('nssf')} />
            <In id={`eh-${e.id}`} label={t('emp.sha')} {...k('sha')} />
          </Row3>
          <Err>{err}</Err>
          <Row2>
            <Btn
              onClick={() => {
                const g = cents(f.gross),
                  a = cents(f.allow || '0');
                if (!f.name.trim()) return setErr(t('err.name'));
                if (!(g >= 0) || !(a >= 0)) return setErr(t('err.payNeg'));
                setErr('');
                void saveRecord(b.orgId, 'employee', {
                  ...e,
                  name: f.name.trim().slice(0, 60),
                  title: f.title.trim().slice(0, 40),
                  gross: g,
                  allow: a,
                  phone: f.phone.trim(),
                  pin: f.pin.trim().toUpperCase().slice(0, 11),
                  idno: f.idno.trim(),
                  nssf: f.nssf.trim(),
                  sha: f.sha.trim(),
                });
                toast(t('emp.saved'));
              }}
            >
              {t('save')}
            </Btn>
            <Btn
              onClick={() =>
                void saveRecord(b.orgId, 'employee', { ...e, active: e.active === false })
              }
            >
              {e.active === false ? t('emp.markWorking') : t('emp.markLeft')}
            </Btn>
          </Row2>
        </div>
      ) : null}
    </details>
  );
}

export function Employees() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const act = b.emps.filter((e) => e.active !== false);
  const tot = act.reduce((a, e) => a + e.gross + e.allow, 0);
  const [f, setF] = useState({ name: '', title: '', gross: '', allow: '', phone: '', pin: '' });
  const [err, setErr] = useState('');
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.employees')}</h1>
      <Stats>
        <Stat k={t('emp.staff')} v={String(act.length)} />
        <Stat k={t('emp.monthlyGross')} v={fmt(tot)} />
      </Stats>
      <Box>
        {!b.emps.length ? <Empty>{t('emp.none')}</Empty> : null}
        <div>
          {b.emps.map((e) => (
            <EmpRow key={e.id + (b.versions.get('employee:' + e.id) ?? 0)} e={e} />
          ))}
        </div>
      </Box>
      {b.can('employees.manage') ? (
        <Fold title={t('emp.add')}>
          <Row2>
            <In
              id="emn"
              label={t('emp.fullName')}
              maxLength={60}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
            <In
              id="emt"
              label={t('emp.title')}
              maxLength={40}
              value={f.title}
              onChange={(e) => setF({ ...f, title: e.target.value })}
            />
          </Row2>
          <Row2>
            <In
              id="emg"
              label={t('emp.basic')}
              inputMode="decimal"
              value={f.gross}
              onChange={(e) => setF({ ...f, gross: e.target.value })}
            />
            <In
              id="ema"
              label={t('emp.allow')}
              inputMode="decimal"
              placeholder="0"
              value={f.allow}
              onChange={(e) => setF({ ...f, allow: e.target.value })}
            />
          </Row2>
          <Row2>
            <In
              id="emp"
              label={t('emp.phone')}
              inputMode="tel"
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
            <In
              id="emk"
              label={t('kraPin')}
              value={f.pin}
              onChange={(e) => setF({ ...f, pin: e.target.value })}
            />
          </Row2>
          <Muted>{t('emp.addHint')}</Muted>
          <Err>{err}</Err>
          <Btn
            kind="primary"
            onClick={() => {
              const n = f.name.trim(),
                g = cents(f.gross),
                a = cents(f.allow || '0');
              if (!n || !(g > 0)) return setErr(t('err.empNamePay'));
              if (!(a >= 0)) return setErr(t('err.payNeg'));
              setErr('');
              void saveRecord(b.orgId, 'employee', {
                id: newId(),
                name: n.slice(0, 60),
                title: f.title.trim().slice(0, 40),
                gross: g,
                allow: a,
                phone: f.phone.trim(),
                pin: f.pin.trim().toUpperCase().slice(0, 11),
                idno: '',
                nssf: '',
                sha: '',
                active: true,
              });
              setF({ name: '', title: '', gross: '', allow: '', phone: '', pin: '' });
              toast(t('emp.added'));
            }}
          >
            {t('emp.add')}
          </Btn>
        </Fold>
      ) : null}
    </>
  );
}
