import { useRef, useState } from 'react'
import { CheckCircle2, Download, FileSpreadsheet, TriangleAlert, Upload } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { download, parseCsv, toCsv } from '../../lib/csv'
import { Alert, Badge, Button, Card, PageHeader } from '../../components/ui'
import { Link } from 'react-router-dom'

type Kind = 'items' | 'customers' | 'suppliers'
interface Col { key: string; header: string; required?: boolean; note: string; example: string; numeric?: boolean; date?: boolean }

const CONTACT_COLS = (who: string): Col[] => [
  { key: 'name', header: `${who} Name`, required: true, note: 'Rows with no name are skipped.', example: `${who} Name 1` },
  { key: 'mobile', header: 'Mobile', note: 'Must be new: a number already in the system is refused.', example: '08011112222' },
  { key: 'email', header: 'Email', note: '', example: 'name@example.com' },
  { key: 'phone', header: 'Phone', note: '', example: '08033334444' },
  { key: 'gstin', header: 'GST Number', note: '', example: '' },
  { key: 'tax_number', header: 'TAX Number', note: '', example: '' },
  { key: 'country', header: 'Country Name', note: 'Created if it is new.', example: 'Nigeria' },
  { key: 'state', header: 'State Name', note: 'Created if it is new.', example: 'Gombe' },
  { key: 'city', header: 'City', note: '', example: 'Gombe' },
  { key: 'postcode', header: 'Postcode', note: '', example: '760001' },
  { key: 'address', header: 'Address', note: '', example: 'Behind the market' },
  { key: 'opening_balance', header: 'Opening Balance', note: 'What they owed (or you owed them) before today. Leave empty for 0.', example: '0', numeric: true },
]

const CONFIG: Record<Kind, { title: string; subtitle: string; noun: string; fn: 'import_items' | 'import_contacts'; kind?: string; cols: Col[]; back: { to: string; label: string }; file: string }> = {
  items: {
    title: 'Import Items', subtitle: 'Add many items at once from a CSV file.', noun: 'items', fn: 'import_items', file: 'import-items-example.csv', back: { to: '/items', label: 'Items list' },
    cols: [
      { key: 'name', header: 'Item Name', required: true, note: 'Rows with no name are skipped.', example: 'Table water 50cl (pack)' },
      { key: 'category', header: 'Category Name', note: 'Created if it is new.', example: 'Sachet Bags' },
      { key: 'sku', header: 'SKU', note: '', example: 'TW-50' },
      { key: 'hsn', header: 'HSN', note: '', example: '' },
      { key: 'unit', header: 'Unit Name', note: 'Created if it is new.', example: 'Pack' },
      { key: 'alert_qty', header: 'Alert Quantity', note: 'Whole number. Shown as "running low" at or below this.', example: '20', numeric: true },
      { key: 'brand', header: 'Brand Name', note: 'Created if it is new.', example: 'Example Brand' },
      { key: 'expire_date', header: 'Expire Date', note: 'Day-month-year, e.g. 31-12-2027.', example: '', date: true },
      { key: 'price', header: 'Purchase Price', note: 'What you pay, before tax.', example: '100', numeric: true },
      { key: 'tax_name', header: 'Tax Name', note: 'An existing tax, or a new one (then fill Tax Value).', example: 'VAT' },
      { key: 'tax_rate', header: 'Tax Value', note: 'Percent, e.g. 7.5. Only needed for a new tax.', example: '7.5', numeric: true },
      { key: 'tax_type', header: 'Tax Type', note: 'Inclusive or Exclusive. Empty = Exclusive.', example: 'Exclusive' },
      { key: 'sales_price', header: 'Sales Price', note: 'Empty = same as Purchase Price.', example: '120', numeric: true },
      { key: 'stock', header: 'Opening Stock', note: 'Whole number. Recorded as a stock entry.', example: '10', numeric: true },
      { key: 'barcode', header: 'Barcode', note: 'Must be new: used by no other item.', example: '' },
      { key: 'discount_type', header: 'Discount Type', note: 'Percentage or Fixed. Empty = Percentage.', example: 'Percentage' },
      { key: 'discount', header: 'Discount', note: 'Empty = none.', example: '0', numeric: true },
    ],
  },
  customers: { title: 'Import Customers', subtitle: 'Add many customers at once from a CSV file.', noun: 'customers', fn: 'import_contacts', kind: 'customer', file: 'import-customers-example.csv', back: { to: '/customers', label: 'Customers list' }, cols: CONTACT_COLS('Customer') },
  suppliers: { title: 'Import Suppliers', subtitle: 'Add many suppliers at once from a CSV file.', noun: 'suppliers', fn: 'import_contacts', kind: 'supplier', file: 'import-suppliers-example.csv', back: { to: '/suppliers', label: 'Suppliers list' }, cols: CONTACT_COLS('Supplier') },
}

/** dd-mm-yyyy, dd/mm/yyyy or yyyy-mm-dd -> yyyy-mm-dd. Anything else is passed on so the database can name the problem. */
function isoDate(v: string): string {
  const t = v.trim()
  let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  return t
}

interface Outcome { ok: boolean; errors?: { row: string; message: string }[]; error_count?: number; count?: number; imported?: number; skipped?: number; [k: string]: unknown }

export default function ImportPage({ kind }: { kind: Kind }) {
  const cfg = CONFIG[kind]
  const input = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState('')
  const [rows, setRows] = useState<Record<string, string>[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<'check' | 'import' | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [done, setDone] = useState<Outcome | null>(null)

  async function onFile(f: File | undefined) {
    setProblem(null); setOutcome(null); setDone(null); setRows(null)
    if (!f) return
    setFileName(f.name)
    if (!/\.csv$/i.test(f.name)) return setProblem('Please choose a CSV file (in Excel: File > Save As > CSV).')
    if (f.size > 5_000_000) return setProblem('That file is too big. Split it into smaller files.')
    const table = parseCsv(await f.text())
    if (table.length < 2) return setProblem('The file has no data rows under the heading row.')
    const head = table[0].map((h) => h.trim().toLowerCase())
    const want = cfg.cols.map((c) => c.header.toLowerCase())
    // The columns must be in the same order as the sample file (as in the original system)
    if (head.length < cfg.cols.length || want.some((w, i) => head[i] !== w)) {
      const firstWrong = want.findIndex((w, i) => head[i] !== w)
      return setProblem(`The columns do not match the sample file. Column ${firstWrong + 1} should be "${cfg.cols[firstWrong].header}" but is "${table[0][firstWrong] ?? ''}". Download the sample file and keep its heading row.`)
    }
    if (table.length - 1 > 2000) return setProblem('A file can have at most 2000 rows. Split it into smaller files.')
    const data = table.slice(1).map((cells, i) => {
      const o: Record<string, string> = { _row: String(i + 2) }
      cfg.cols.forEach((c, j) => {
        let v = (cells[j] ?? '').trim()
        if (c.numeric && /^[0-9]{1,3}(,[0-9]{3})+(\.[0-9]+)?$/.test(v)) v = v.replace(/,/g, '')   // 1,500.50 -> 1500.50
        if (c.date && v) v = isoDate(v)
        o[c.key] = v
      })
      return o
    })
    setRows(data)
  }

  async function run(checkOnly: boolean) {
    if (!rows) return
    setBusy(checkOnly ? 'check' : 'import'); setProblem(null)
    const args = cfg.fn === 'import_items' ? { p_rows: rows, p_check_only: checkOnly } : { p_kind: cfg.kind, p_rows: rows, p_check_only: checkOnly }
    const { data, error } = await supabase.rpc(cfg.fn, args)
    setBusy(null)
    if (error) return setProblem(error.message)
    const res = data as Outcome
    if (checkOnly) setOutcome(res)
    else if (res.ok) { setDone(res); setRows(null); setOutcome(null); setFileName(''); if (input.current) input.current.value = '' }
    else setOutcome(res)
  }

  const sample = () => download(cfg.file, toCsv([cfg.cols.map((c) => c.header), cfg.cols.map((c) => c.example), cfg.cols.map((c) => c.example)]))
  const present = rows?.filter((r) => r.name).length ?? 0
  const created = done ? Object.entries(done).filter(([k, v]) => k.startsWith('new_') && Number(v) > 0).map(([k, v]) => `${v} new ${k.replace('new_', '')}`) : []

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={cfg.title} subtitle={cfg.subtitle} actions={<Button variant="secondary" onClick={sample}><Download className="h-4 w-4" /> Download sample file</Button>} />

      {done && (
        <Card className="mb-5 flex items-start gap-4 border border-emerald-100 bg-emerald-50 p-5">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
          <div className="text-sm text-emerald-900">
            <p className="font-semibold">{Number(done.imported).toLocaleString()} {cfg.noun} imported.</p>
            {created.length > 0 && <p className="mt-1">Also created: {created.join(', ')}.</p>}
            {Number(done.skipped) > 0 && <p className="mt-1">{done.skipped} row(s) with no name were skipped.</p>}
            <Link to={cfg.back.to} className="mt-2 inline-block font-medium text-emerald-800 underline">Go to the {cfg.back.label}</Link>
          </div>
        </Card>
      )}

      <Card className="mb-5 p-5 sm:p-6">
        <h3 className="text-base font-semibold text-slate-900">1. Choose your file</h3>
        <p className="mt-1 text-sm text-slate-500">A CSV file with the same columns, in the same order, as the sample file. In Excel: File &gt; Save As &gt; CSV.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" id="csv-file" onChange={(e) => void onFile(e.target.files?.[0])} />
          <label htmlFor="csv-file" className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-[0_1px_2px_rgb(15_23_42/0.05)] hover:bg-slate-50"><Upload className="h-4 w-4" /> Choose CSV file…</label>
          {fileName && <span className="flex items-center gap-2 text-sm text-slate-600"><FileSpreadsheet className="h-4 w-4 text-slate-400" /> {fileName}{rows && <Badge tone="blue">{present} {cfg.noun}</Badge>}</span>}
        </div>
        {problem && <div className="mt-4"><Alert>{problem}</Alert></div>}

        {rows && (
          <>
            <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[40rem] text-left text-xs">
                <thead className="bg-slate-50 uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2 font-medium">Row</th>{cfg.cols.slice(0, 7).map((c) => <th key={c.key} className="px-3 py-2 font-medium">{c.header}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.slice(0, 6).map((r) => <tr key={r._row}><td className="px-3 py-1.5 text-slate-400">{r._row}</td>{cfg.cols.slice(0, 7).map((c) => <td key={c.key} className="max-w-[10rem] truncate px-3 py-1.5 text-slate-700">{r[c.key] || <span className="text-slate-300">—</span>}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
            {rows.length > 6 && <p className="mt-2 text-xs text-slate-400">Showing the first 6 of {rows.length} rows.</p>}

            <h3 className="mt-6 text-base font-semibold text-slate-900">2. Check, then import</h3>
            <p className="mt-1 text-sm text-slate-500">The whole file is checked first. Nothing is saved unless every row is fine.</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button variant="secondary" busy={busy === 'check'} onClick={() => run(true)} disabled={busy !== null}>Check file</Button>
              <Button busy={busy === 'import'} onClick={() => run(false)} disabled={busy !== null || !present}>Import {present} {cfg.noun}</Button>
            </div>
          </>
        )}

        {outcome?.ok && <div className="mt-4"><Alert tone="success">The file is fine: {outcome.count} {cfg.noun} are ready to import{Number(outcome.skipped) > 0 ? ` (${outcome.skipped} rows with no name will be skipped)` : ''}.</Alert></div>}
        {outcome && !outcome.ok && outcome.errors && (
          <div className="mt-4 rounded-xl border border-red-100 bg-red-50 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-red-800"><TriangleAlert className="h-4 w-4" /> {outcome.error_count} problem{outcome.error_count === 1 ? '' : 's'} found. Nothing was imported. Fix the file and choose it again.</p>
            <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto text-sm text-red-900">
              {outcome.errors.map((e, i) => <li key={i}><b>Row {e.row}:</b> {e.message}</li>)}
              {Number(outcome.error_count) > outcome.errors.length && <li className="text-red-700">…and {Number(outcome.error_count) - outcome.errors.length} more.</li>}
            </ul>
          </div>
        )}
      </Card>

      <Card className="p-5 sm:p-6">
        <h3 className="text-base font-semibold text-slate-900">What goes in each column</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-400"><tr><th className="py-2 pr-3 font-medium">#</th><th className="py-2 pr-3 font-medium">Column</th><th className="py-2 font-medium">Notes</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {cfg.cols.map((c, i) => (
                <tr key={c.key}><td className="py-2 pr-3 text-slate-400">{i + 1}</td><td className="py-2 pr-3 font-medium text-slate-800">{c.header} {c.required && <Badge tone="red">Required</Badge>}</td><td className="py-2 text-slate-500">{c.note || '—'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
