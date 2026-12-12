import type { Report } from '@duka/ledger';

/** Renders a ledger report (cols + rows of formatted cells). Server Component. */
export function ReportTable({ title, report }: { title: string; report: Report }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4" aria-labelledby={slug(title)}>
      <h2 id={slug(title)} className="font-display text-lg font-bold">
        {title}
      </h2>
      <p className="mb-3 text-sm text-muted">{report.sub}</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm tabular-nums">
          <thead>
            <tr>
              {report.cols.map((c, i) => (
                <th
                  key={i}
                  scope="col"
                  className={`border-b border-line py-1.5 font-semibold ${c.a === 'l' ? 'text-left' : 'text-right'}`}
                >
                  {c.t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r, i) =>
              r.k === 'h' || r.k === 'n' ? (
                <tr key={i}>
                  <td
                    colSpan={report.cols.length}
                    className={r.k === 'h' ? 'pt-3 font-semibold' : 'pt-2 text-xs text-muted'}
                  >
                    {r.c[0]}
                  </td>
                </tr>
              ) : (
                <tr key={i} className={r.k === 't' ? 'font-semibold' : ''}>
                  {report.cols.map((c, j) => (
                    <td
                      key={j}
                      className={`py-1 ${r.k === 't' ? 'border-t border-line' : ''} ${c.a === 'l' ? 'text-left' : 'text-right'}`}
                    >
                      {r.c[j] ?? ''}
                    </td>
                  ))}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const slug = (s: string) => 'r-' + s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
