'use client';
import { label } from '@duka/ledger';
import { useMemo, useState } from 'react';
import { saveRecord } from '@/lib/local/sync';
import { Box, Btn, Empty, Err, Fold, In, Row2, useB, useToast } from '../kit';
import { useBooks } from '../provider';
import { DateIn, NameIn, knownCustomers, newId, supplierNames } from '../shared';

/** Notes and follow-ups, with an optional date and contact (prototype viewNotes). */
export function Notes() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const [who, setWho] = useState('');
  const [err, setErr] = useState('');
  const names = useMemo(
    () => [...new Set([...knownCustomers(b), ...supplierNames(b)])].sort(),
    [b],
  );
  const open = b.notes
    .filter((n) => !n.done)
    .sort((a, c) => ((a.due || '9999') < (c.due || '9999') ? -1 : 1));
  const done = b.notes.filter((n) => n.done);
  const can = b.can('notes.write');
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.notes')}</h1>
      {can ? (
        <Box title={t('notes.new')}>
          <In
            id="nt"
            label={t('note')}
            maxLength={200}
            placeholder={t('notes.eg')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Row2>
            <DateIn id="nd" label={t('notes.remind')} value={due} onChange={setDue} />
            <NameIn id="nc" label={t('notes.about')} value={who} names={names} onChange={setWho} />
          </Row2>
          <Err>{err}</Err>
          <Btn
            kind="primary"
            onClick={() => {
              if (!text.trim()) return setErr(t('notes.writeFirst'));
              setErr('');
              void saveRecord(b.orgId, 'note', {
                id: newId(),
                text: text.trim().slice(0, 200),
                due,
                contact: who.trim().slice(0, 60),
                done: false,
                created: b.today,
              });
              setText('');
              setDue('');
              setWho('');
              toast(t('notes.saved'));
            }}
          >
            {t('notes.save')}
          </Btn>
        </Box>
      ) : null}
      <Box title={t('notes.todo')}>
        {!open.length ? <Empty>{t('notes.nothing')}</Empty> : null}
        <ul>
          {open.map((n) => {
            const late = n.due && n.due < b.today;
            return (
              <li
                key={n.id}
                className="flex items-center justify-between gap-2 border-t border-line py-2 first:border-0"
              >
                <span>
                  <b>{n.text}</b>
                  <span className="block text-xs text-muted">
                    {n.contact ? n.contact + ' · ' : ''}
                    {n.due ? (
                      <span className={late ? 'text-bad' : ''}>
                        {late ? t('notes.overdue', { date: label(n.due) }) : label(n.due)}
                      </span>
                    ) : (
                      t('notes.noDate')
                    )}
                  </span>
                </span>
                {can ? (
                  <Btn
                    size="sm"
                    onClick={() => void saveRecord(b.orgId, 'note', { ...n, done: true })}
                  >
                    {t('done')}
                  </Btn>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Box>
      {done.length ? (
        <Fold title={t('notes.doneN', { n: done.length })}>
          <ul>
            {done
              .slice(-15)
              .reverse()
              .map((n) => (
                <li
                  key={n.id}
                  className="flex items-center justify-between gap-2 border-t border-line py-2 text-muted first:border-0"
                >
                  {n.text}
                  {can ? (
                    <Btn
                      size="sm"
                      onClick={() => void saveRecord(b.orgId, 'note', n, { deleted: true })}
                    >
                      {t('remove')}
                    </Btn>
                  ) : null}
                </li>
              ))}
          </ul>
        </Fold>
      ) : null}
    </>
  );
}
