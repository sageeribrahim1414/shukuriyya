import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Printer } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { fmtNum } from '../../lib/money'
import { todayLocal } from '../../lib/date'
import { useLookups } from '../../lib/useLookups'
import { usePaymentTypes } from '../../lib/usePaymentTypes'
import { useSite } from '../../site/siteContext'
import { AsyncPicker, type PickerOption } from '../../components/AsyncPicker'
import { Alert, Badge, Button, Card, PageHeader, inputCls } from '../../components/ui'
import { Spinner } from '../../components/Brand'
import { payTone } from '../docs/DocumentDetail'
import { type ColDef, type ReportDef, type FilterState, colsOf, emptyFilters, csvOf, download } from './reportDefs'

const PAGE = 50

/** Date range with one-click presets. */
export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const t = todayLocal()
  const d = new Date()
  const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
  const presets: [string, () => [string, string]][] = [
    ['Today', () => [t, t]],
    ['This month', () => [iso(new Date(d.getFullYear(), d.getMonth(), 1)), t]],
    ['Last month', () => [iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))]],
    ['This year', () => [iso(new Date(d.getFullYear(), 0, 1)), t]],
    ['All time', () => ['', '']],
  ]
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {presets.map(([label, f]) => {
          const [a, b] = f()
          const on = a === from && b === to
          return <button key={label} type="button" onClick={() => onChange(a, b)} className={`rounded-full px-3 py-1 text-xs font-medium ${on ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{label}</button>
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" className={`${inputCls} !w-auto min-w-0 flex-1 sm:flex-none`} value={from} onChange={(e) => onChange(e.target.value, to)} aria-label="From date" />
        <span className="text-slate-400">to</span>
        <input type="date" className={`${inputCls} !w-auto min-w-0 flex-1 sm:flex-none`} value={to} onChange={(e) => onChange(from, e.target.value)} aria-label="To date" />
      </div>
    </div>
  )
}

/** `size` 0 = a report that returns one summary and takes no paging arguments (Profit & Loss). */
export function useReport(def: Pick<ReportDef, 'fn' | 'params'>, f: FilterState, page: number, size = PAGE) {
  const [data, setData] = useState<{ count: number; totals: Row; rows: Row[]; [k: string]: unknown } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const key = JSON.stringify([def.fn, f, page])
  useEffect(() => {
    let alive = true
    setLoading(true)
    const t = setTimeout(async () => {
      const { data: d, error: err } = await supabase.rpc(def.fn, size > 0 ? { ...def.params(f), p_limit: size, p_offset: page * size } : def.params(f))
      if (!alive) return
      setLoading(false)
      if (err) { setError(err.message); return }
      setError(null); setData(d)
    }, 150)
    return () => { alive = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return { data, error, loading }
}

export default function ReportPage({ def }: { def: ReportDef }) {
  const site = useSite()
  const lookups = useLookups()
  const payTypes = usePaymentTypes()
  const [f, setF] = useState<FilterState>(() => emptyFilters(def))
  const [page, setPage] = useState(0)
  const [exporting, setExporting] = useState(false)
  const { data, error, loading } = useReport(def, f, page)
  const [expCats, setExpCats] = useState<Row[]>([])
  useEffect(() => { if (def.filters.includes('expCategory')) supabase.from('db_expense_category').select('id, category_name').order('category_name').limit(500).then(({ data: d }) => setExpCats((d ?? []) as Row[])) }, [def])

  const set = useCallback((patch: Partial<FilterState>) => { setF((x) => ({ ...x, ...patch })); setPage(0) }, [])

  const searchParty = useCallback(async (term: string): Promise<PickerOption[]> => {
    const supplierSide = def.party === 'supplier'
    const table = supplierSide ? 'db_suppliers' : 'db_customers'
    const nameCol = supplierSide ? 'supplier_name' : 'customer_name'
    const codeCol = supplierSide ? 'supplier_code' : 'customer_code'
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    let q = supabase.from(table).select(`id, ${nameCol}, ${codeCol}`).order(nameCol).limit(20)
    if (t) q = q.or(`${nameCol}.ilike.%${t}%,${codeCol}.ilike.%${t}%`)
    const { data: d } = await q
    return ((d ?? []) as unknown as Row[]).map((r) => ({ id: r.id, label: r[nameCol], sub: r[codeCol] }))
  }, [def.party])

  const searchItem = useCallback(async (term: string): Promise<PickerOption[]> => {
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    let q = supabase.from('db_items').select('id, item_name, item_code').order('item_name').limit(20)
    if (t) q = q.or(`item_name.ilike.%${t}%,item_code.ilike.%${t}%`)
    const { data: d } = await q
    return ((d ?? []) as Row[]).map((r) => ({ id: r.id, label: r.item_name, sub: r.item_code }))
  }, [])

  const pages = Math.max(1, Math.ceil((data?.count ?? 0) / PAGE))
  const cols = colsOf(def, f)
  const cell = (c: ColDef, r: Row) => {
    const v = r[c.key]
    if (c.kind === 'money') return fmtNum(v)
    if (c.kind === 'qty') return v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })
    if (c.kind === 'badge') return <Badge tone={payTone(v)}>{v ?? '—'}</Badge>
    if (c.kind === 'days') return Number(v) > 0 ? `${v} days` : '—'
    if (c.kind === 'profit') return <span className={Number(v) < 0 ? 'font-medium text-red-600' : 'font-medium text-emerald-700'}>{fmtNum(v)}</span>
    return v == null || v === '' ? '—' : String(v)
  }

  async function exportCsv() {
    setExporting(true)
    const { data: all } = await supabase.rpc(def.fn, { ...def.params(f), p_limit: 50000, p_offset: 0 })
    setExporting(false)
    if (all) download(`${def.id}-${todayLocal()}.csv`, csvOf(def, all.rows, all.totals, f), 'text/csv;charset=utf-8')
  }

  const filterSummary = useMemo(() => [f.from || f.to ? `${f.from || 'start'} to ${f.to || 'today'}` : 'All dates'].join(' · '), [f.from, f.to])
  const has = (k: ReportDef['filters'][number]) => def.filters.includes(k)

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={def.title} subtitle={def.subtitle} actions={<>
        <Button variant="secondary" onClick={exportCsv} busy={exporting} disabled={!data?.count}><Download className="h-4 w-4" /> Export CSV</Button>
        <Button variant="secondary" onClick={() => window.print()} disabled={!data?.count}><Printer className="h-4 w-4" /> Print</Button>
      </>} />

      <Card className="no-print mb-4 p-4 sm:p-5">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {has('dates') && <div className="md:col-span-2"><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Period</p><DateRange from={f.from} to={f.to} onChange={(a, b) => set({ from: a, to: b })} /></div>}
          {has('asOf') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Expired on or before</p><input type="date" className={inputCls} value={f.asOf} onChange={(e) => set({ asOf: e.target.value })} /></div>}
          {has('party') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">{def.party === 'supplier' ? 'Supplier' : 'Customer'}</p><AsyncPicker value={f.party?.id ?? null} valueLabel={f.party?.label} search={searchParty} clearable placeholder="Everyone" onPick={(o) => set({ party: o ? { id: o.id, label: o.label } : null })} /></div>}
          {has('item') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Item</p><AsyncPicker value={f.item?.id ?? null} valueLabel={f.item?.label} search={searchItem} clearable placeholder="All items" onPick={(o) => set({ item: o ? { id: o.id, label: o.label } : null })} /></div>}
          {has('category') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Category</p><select className={inputCls} value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">All categories</option>{lookups.categories.map((c) => <option key={c.id} value={c.id}>{c.category_name}</option>)}</select></div>}
          {has('brand') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Brand</p><select className={inputCls} value={f.brand} onChange={(e) => set({ brand: e.target.value })}><option value="">All brands</option>{lookups.brands.map((b) => <option key={b.id} value={b.id}>{b.brand_name}</option>)}</select></div>}
          {has('expCategory') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Category</p><select className={inputCls} value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">All categories</option>{expCats.map((c) => <option key={c.id} value={c.id}>{c.category_name}</option>)}</select></div>}
          {has('status') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Payment</p><select className={inputCls} value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="">Any</option><option>Paid</option><option>Partial</option><option>Unpaid</option></select></div>}
          {has('payType') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Payment type</p><select className={inputCls} value={f.type} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option>{payTypes.map((t) => <option key={t}>{t}</option>)}</select></div>}
          {has('group') && <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Show by</p><select className={inputCls} value={f.group} onChange={(e) => set({ group: e.target.value })}><option value="item">Item</option><option value="category">Category</option><option value="brand">Brand</option></select></div>}
          {has('low') && <label className="flex items-center gap-2.5 self-end pb-2.5 text-sm text-slate-700"><input type="checkbox" checked={f.low} onChange={(e) => set({ low: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Only items at or below their alert level</label>}
        </div>
      </Card>

      {/* printed heading (hidden on screen) */}
      <div className="hidden print:mb-4 print:block"><h2 className="text-lg font-semibold">{site.siteName} · {def.title}</h2><p className="text-sm text-slate-600">{def.id === 'stock' ? 'As of today' : filterSummary}</p></div>

      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      {data && def.totals.length > 0 && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl bg-white px-4 py-3 shadow-card"><p className="text-xs text-slate-400">Records</p><p className="text-lg font-semibold tabular-nums text-slate-900">{Number(data.count).toLocaleString()}</p></div>
          {def.totals.map((t) => (
            <div key={t.key} className="rounded-xl bg-white px-4 py-3 shadow-card"><p className="text-xs text-slate-400">{t.label}</p><p className="text-lg font-semibold tabular-nums text-slate-900">{t.kind === 'qty' ? Number(data.totals[t.key] ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 }) : site.money(data.totals[t.key] as number)}</p></div>
          ))}
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="relative overflow-x-auto">
          <table className="w-full text-left text-sm" style={{ minWidth: def.minWidth ?? '44rem' }}>
            <thead className="bg-slate-50/60 text-xs uppercase tracking-wide text-slate-500">
              <tr>{cols.map((c) => <th key={c.header} className={`px-4 py-3 font-medium first:pl-5 last:pr-5 ${c.align === 'right' || ['money', 'qty', 'profit'].includes(c.kind ?? '') ? 'text-right' : ''}`}>{c.header}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.rows ?? []).map((r, i) => (
                <tr key={`${r.id ?? r.name ?? i}-${i}`} className="hover:bg-slate-50/50">
                  {cols.map((c) => <td key={c.header} className={`px-4 py-2.5 first:pl-5 last:pr-5 ${c.align === 'right' || ['money', 'qty', 'profit'].includes(c.kind ?? '') ? 'text-right tabular-nums' : ''} ${c.strong ? 'font-medium text-slate-900' : 'text-slate-700'}`}>{cell(c, r)}</td>)}
                </tr>
              ))}
              {data && data.rows.length > 0 && def.totals.length > 0 && (
                <tr className="bg-slate-50 font-semibold text-slate-900">
                  {cols.map((c, i) => {
                    const t = def.totals.find((x) => x.key === c.totalKey)
                    return <td key={c.header} className={`px-4 py-3 first:pl-5 last:pr-5 ${['money', 'qty', 'profit'].includes(c.kind ?? '') ? 'text-right tabular-nums' : ''}`}>{i === 0 ? 'Total (all pages)' : t ? (t.kind === 'qty' ? Number(data.totals[t.key] ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 }) : fmtNum(data.totals[t.key] as number)) : ''}</td>
                  })}
                </tr>
              )}
            </tbody>
          </table>
          {loading && !data && <div className="flex justify-center py-14 text-brand-500"><Spinner className="h-6 w-6" /></div>}
          {data && data.rows.length === 0 && <p className="px-6 py-14 text-center text-sm text-slate-500">No records for these filters.</p>}
          {loading && data && <div className="pointer-events-none absolute inset-0 bg-page/50" />}
        </div>
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
          <span>{data ? (data.count ? `Showing ${page * PAGE + 1}–${Math.min(data.count, (page + 1) * PAGE)} of ${Number(data.count).toLocaleString()}` : 'No records') : ''}</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage(page - 1)} disabled={page === 0} className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-40" aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
            <span className="px-2 tabular-nums">Page {page + 1} of {pages}</span>
            <button onClick={() => setPage(page + 1)} disabled={page + 1 >= pages} className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-40" aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      </Card>
      {(data as Record<string, unknown> | null)?.by_type != null && Object.keys((data as unknown as { by_type: Row }).by_type).length > 0 && <Split title="By payment type" parts={(data as unknown as { by_type: Row }).by_type} money={site.money} />}
      {(data as Record<string, unknown> | null)?.by_category != null && Object.keys((data as unknown as { by_category: Row }).by_category).length > 0 && <Split title="By category" parts={(data as unknown as { by_category: Row }).by_category} money={site.money} />}
    </div>
  )
}

function Split({ title, parts, money }: { title: string; parts: Row; money: (n: number) => string }) {
  const entries = Object.entries(parts).sort((a, b) => Number(b[1]) - Number(a[1]))
  return (
    <Card className="mt-4 p-5">
      <h3 className="mb-3 text-sm font-semibold text-slate-900">{title} <span className="font-normal text-slate-400">(all matching records)</span></h3>
      <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map(([k, v]) => <div key={k} className="flex justify-between border-b border-slate-100 py-1.5 text-sm"><dt className="text-slate-600">{k}</dt><dd className="font-medium tabular-nums text-slate-900">{money(Number(v))}</dd></div>)}
      </dl>
    </Card>
  )
}
