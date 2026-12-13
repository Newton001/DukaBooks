'use client'
import { useState } from 'react'
import { ModuleProps } from '@/lib/duka/types'
import { accounts, addTx, COA_TYPES, num, todayStr, monthStart, lockCheck } from '@/lib/duka/engine'
import { makeReport, REPORTS, ReportFilters } from '@/lib/duka/reports'
import { exportPDF, exportXLSX, exportAllXLSX, copyReport, printReport } from '@/lib/duka/exports'
import { Panel, Input, Select, Action, Grid, DataTable } from './operations'
export function Accounting(p: ModuleProps & { authorizeExport: (all?: boolean) => Promise<void> }) {
  const [id, ID] = useState('pl'),
    [f, F] = useState<ReportFilters>({ from: monthStart(), to: todayStr(), asAt: todayStr() }),
    [error, E] = useState(''),
    [code, C] = useState(''),
    [name, N] = useState(''),
    [type, T] = useState('exp'),
    [memo, M] = useState(''),
    [date, D] = useState(todayStr()),
    [lines, L] = useState([
      { acc: '1000', dr: 0, cr: 0 },
      { acc: '3000', dr: 0, cr: 0 },
    ])
  const report = makeReport(p.book, id, f, p.R)
  async function run(fn: () => any) {
    E('')
    try {
      await fn()
    } catch (e) {
      E(e instanceof Error ? e.message : 'Could not complete action.')
    }
  }
  return (
    <div className="space-y-6">
      {error && <p role="alert">{error}</p>}
      <Panel title="Financial reports">
        <Grid>
          <Select label="Report" value={id} options={REPORTS} onChange={(e: any) => ID(e.target.value)} />
          {['from', 'to', 'asAt'].map((k) => (
            <Input
              key={k}
              type="date"
              label={k === 'asAt' ? 'As at' : k === 'from' ? 'From' : 'To'}
              value={(f as any)[k]}
              onChange={(e: any) => F({ ...f, [k]: e.target.value })}
            />
          ))}
          <Select
            label="Account"
            value={f.account || ''}
            options={[
              ['', 'All accounts'],
              ...Object.entries(accounts(p.book)).map(([k, v]) => [k, `${k} · ${v}`]),
            ]}
            onChange={(e: any) => F({ ...f, account: e.target.value })}
          />
          <Select
            label="Product"
            value={f.item || ''}
            options={[['', 'All products'], ...p.book.items.map((i) => [i.id, i.name])]}
            onChange={(e: any) => F({ ...f, item: e.target.value })}
          />
          <Select
            label="Location"
            value={f.wh || ''}
            options={[['', 'All locations'], ...p.book.whs.map((w) => [w.id, w.name])]}
            onChange={(e: any) => F({ ...f, wh: e.target.value })}
          />
          <Input
            label="Partner"
            value={f.partner || ''}
            onChange={(e: any) => F({ ...f, partner: e.target.value })}
          />
          <Select
            label="Sales representative"
            value={f.rep || ''}
            options={[['', 'All representatives'], ...p.book.reps.map((r) => [r.id, r.name])]}
            onChange={(e: any) => F({ ...f, rep: e.target.value })}
          />
          <Input
            label="Expense tag"
            value={f.tag || ''}
            onChange={(e: any) => F({ ...f, tag: e.target.value })}
          />
        </Grid>
        <div className="flex flex-wrap gap-2">
          <Action
            onClick={() =>
              run(async () => {
                await p.authorizeExport()
                await exportPDF(p.book, report)
              })
            }
          >
            Download PDF
          </Action>
          <Action
            onClick={() =>
              run(async () => {
                await p.authorizeExport(true)
                exportXLSX(report, p.book)
              })
            }
          >
            Current XLSX
          </Action>
          <Action
            onClick={() =>
              run(async () => {
                await p.authorizeExport(true)
                exportAllXLSX(p.book, f)
              })
            }
          >
            All 25 reports XLSX
          </Action>
          <Action
            onClick={() =>
              run(async () => {
                await p.authorizeExport()
                await copyReport(report)
                p.notify('Report copied')
              })
            }
          >
            Copy report
          </Action>
          <Action
            onClick={() =>
              run(async () => {
                await p.authorizeExport()
                printReport(p.book, report)
              })
            }
          >
            Print / Unicode PDF
          </Action>
        </div>
        <header>
          <h3 className="text-xl font-semibold">
            {p.book.shop} · {report.title}
          </h3>
          <p className="text-sm opacity-60">{report.sub}</p>
        </header>
        <DataTable head={report.cols.map((c) => c.t)}>
          {report.rows.map((r, i) => (
            <tr key={i} className={r.k === 'total' ? 'font-semibold' : ''}>
              {r.c.map((v, j) => (
                <td key={j} className="border-b p-3 tabular-nums">
                  {typeof v === 'number' ? v.toLocaleString('en-KE', { maximumFractionDigits: 2 }) : v}
                </td>
              ))}
            </tr>
          ))}
        </DataTable>
        {!report.rows.length && <p>No entries match these filters.</p>}
        {report.notes?.map((n: string) => (
          <p className="text-sm opacity-60" key={n}>
            {n}
          </p>
        ))}
      </Panel>
      <Panel title="Chart of accounts">
        <Grid>
          <Input label="Account code" value={code} onChange={(e: any) => C(e.target.value)} />
          <Input label="Account name" value={name} onChange={(e: any) => N(e.target.value)} />
          <Select
            label="Account type"
            options={COA_TYPES}
            value={type}
            onChange={(e: any) => T(e.target.value)}
          />
        </Grid>
        <Action
          disabled={p.busy}
          onClick={() =>
            run(async () => {
              if (!/^\d{4}$/.test(code) || !name.trim())
                throw Error('Enter a four-digit code and account name.')
              await p.mutate((b) => {
                const existing = b.coa.find((a) => a.code === code)
                if (existing) {
                  if (existing.type !== type && b.tx.some((t) => JSON.stringify(t).includes(code)))
                    throw Error('Used account types cannot change.')
                  Object.assign(existing, { name: name.trim(), type })
                } else {
                  if (accounts(b)[code]) throw Error('This built-in account code already exists.')
                  b.coa.push({ code, name: name.trim(), type })
                }
              }, 'Account saved')
              C('')
              N('')
            })
          }
        >
          Save custom account
        </Action>
        <DataTable head={['Code', 'Name', 'Type', 'Actions']}>
          {Object.entries(accounts(p.book)).map(([c, n]) => (
            <tr key={c}>
              <td className="p-3 border-b">{c}</td>
              <td className="p-3 border-b">{n}</td>
              <td>{p.book.coa.find((a) => a.code === c)?.type || 'System'}</td>
              <td>
                {p.book.coa.some((a) => a.code === c) && (
                  <>
                    <Action
                      onClick={() => {
                        const a = p.book.coa.find((a) => a.code === c)!
                        C(c)
                        N(n)
                        T(a.type)
                      }}
                    >
                      Edit
                    </Action>
                    <Action
                      disabled={p.busy}
                      onClick={() =>
                        run(async () => {
                          if (!confirm('Remove this unused custom account?')) return
                          await p.mutate((b) => {
                            if (JSON.stringify({ tx: b.tx, cats: b.cats }).includes(JSON.stringify(c)))
                              throw Error('This account is in use.')
                            b.coa = b.coa.filter((a) => a.code !== c)
                          }, 'Account removed')
                        })
                      }
                    >
                      Remove
                    </Action>
                  </>
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      <Panel title="Balanced manual journal">
        <Grid>
          <Input label="Date" type="date" value={date} onChange={(e: any) => D(e.target.value)} />
          <Input label="Memo" value={memo} onChange={(e: any) => M(e.target.value)} />
        </Grid>
        {lines.map((l, i) => (
          <div key={i} className="grid gap-3 md:grid-cols-4">
            <Select
              label="Account"
              options={Object.entries(accounts(p.book)).map(([k, v]) => [k, `${k} ${v}`])}
              value={l.acc}
              onChange={(e: any) => L(lines.map((x, j) => (j === i ? { ...x, acc: e.target.value } : x)))}
            />
            {['dr', 'cr'].map((k) => (
              <Input
                key={k}
                label={k === 'dr' ? 'Debit' : 'Credit'}
                type="number"
                min="0"
                step="any"
                value={(l as any)[k]}
                onChange={(e: any) =>
                  L(lines.map((x, j) => (j === i ? { ...x, [k]: num(e.target.value) } : x)))
                }
              />
            ))}
            <Action onClick={() => L(lines.filter((_, j) => j !== i))}>Remove</Action>
          </div>
        ))}
        <Action onClick={() => L([...lines, { acc: '1000', dr: 0, cr: 0 }])}>Add journal line</Action>
        <Action
          disabled={p.busy}
          onClick={() =>
            run(async () => {
              await p.mutate((b) => {
                lockCheck(b, date)
                const debit = lines.reduce((s, l) => s + l.dr, 0),
                  credit = lines.reduce((s, l) => s + l.cr, 0)
                if (
                  lines.length < 2 ||
                  debit <= 0 ||
                  Math.abs(debit - credit) > 0.005 ||
                  lines.some((l) => l.dr < 0 || l.cr < 0 || (l.dr > 0 && l.cr > 0) || !accounts(b)[l.acc])
                )
                  throw Error('Use valid accounts and equal positive debits and credits.')
                if (!memo.trim()) throw Error('Enter a journal memo.')
                addTx(b, { type: 'journal', memo, lines }, date)
              }, 'Journal posted')
              M('')
            })
          }
        >
          Post balanced journal
        </Action>
      </Panel>
    </div>
  )
}
