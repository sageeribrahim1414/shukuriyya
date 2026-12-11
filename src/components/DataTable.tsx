import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import type { Row, useResource } from '../lib/useResource'
import { Alert, Card, EmptyState, inputCls } from './ui'
import { Spinner } from './Brand'

export interface Column {
  header: string
  /** Database column to sort by (omit = not sortable). */
  sortKey?: string
  render: (row: Row) => ReactNode
  className?: string
  align?: 'left' | 'right' | 'center'
}

const alignCls = { left: 'text-left', right: 'text-right', center: 'text-center' }

export function DataTable({ res, columns, toolbar, searchPlaceholder = 'Search…', empty = 'Nothing here yet.', minWidth = '40rem' }: {
  res: ReturnType<typeof useResource>
  columns: Column[]
  toolbar?: ReactNode
  searchPlaceholder?: string
  empty?: ReactNode
  minWidth?: string
}) {
  const { rows, count, page, setPage, pageSize, q, search, sort, toggleSort, loading, error } = res
  const pages = Math.max(1, Math.ceil(count / pageSize))
  const from = count === 0 ? 0 : page * pageSize + 1
  const to = Math.min(count, (page + 1) * pageSize)

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className={`${inputCls} pl-9`} placeholder={searchPlaceholder} value={q} onChange={(e) => search(e.target.value)} />
        </div>
        {toolbar}
      </div>

      {error && <div className="p-4"><Alert>{error}</Alert></div>}

      <div className="relative overflow-x-auto">
        <table className="w-full text-left text-sm" style={{ minWidth }}>
          <thead className="bg-slate-50/60 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              {columns.map((c) => {
                const active = c.sortKey && sort.col === c.sortKey
                return (
                  <th key={c.header} className={`px-4 py-3 font-medium first:pl-5 last:pr-5 ${alignCls[c.align ?? 'left']}`}>
                    {c.sortKey ? (
                      <button onClick={() => toggleSort(c.sortKey!)} className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-slate-800">
                        {c.header}
                        {active && ((sort.asc ?? true) ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                      </button>
                    ) : c.header}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50/50">
                {columns.map((c) => (
                  <td key={c.header} className={`px-4 py-3 first:pl-5 last:pr-5 ${alignCls[c.align ?? 'left']} ${c.className ?? ''}`}>{c.render(r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {loading && rows.length === 0 && <div className="flex justify-center py-12 text-brand-500"><Spinner className="h-6 w-6" /></div>}
        {!loading && rows.length === 0 && !error && <EmptyState>{q ? 'No matches for your search.' : empty}</EmptyState>}
        {loading && rows.length > 0 && <div className="pointer-events-none absolute inset-0 bg-page/50" />}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
        <span>{count === 0 ? 'No records' : `Showing ${from}–${to} of ${count.toLocaleString()}`}</span>
        <div className="flex items-center gap-1">
          <button onClick={() => setPage(page - 1)} disabled={page === 0} className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-40" aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
          <span className="px-2 tabular-nums">Page {page + 1} of {pages}</span>
          <button onClick={() => setPage(page + 1)} disabled={page + 1 >= pages} className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-40" aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
    </Card>
  )
}

/** Compact on/off switch used for Active / Inactive. */
export function StatusSwitch({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:cursor-not-allowed disabled:opacity-50 ${on ? 'bg-emerald-500' : 'bg-slate-300'}`}
    >
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[1.1rem]' : 'translate-x-0.5'}`} />
    </button>
  )
}
