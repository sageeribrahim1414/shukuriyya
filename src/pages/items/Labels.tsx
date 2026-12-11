import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Eye, Printer, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { useSite } from '../../site/siteContext'
import { AsyncPicker, type PickerOption } from '../../components/AsyncPicker'
import { Alert, Button, Card, PageHeader, inputCls } from '../../components/ui'
import { Barcode } from '../print/codes'

interface Entry { id: number; name: string; code: string; price: number; qty: number }
type Size = 'roll' | 'sheet'

const MAX_LABELS = 500

/** Barcode labels. Default: the original's 2.5 x 1 inch roll labels, one per page. Or a plain A4 sheet. */
export default function LabelsPage() {
  const site = useSite()
  const [q] = useSearchParams()
  const purchaseId = Number(q.get('purchase')) || null
  const [entries, setEntries] = useState<Entry[]>([])
  const [size, setSize] = useState<Size>('roll')
  const [showName, setShowName] = useState(true)
  const [showPrice, setShowPrice] = useState(true)
  const [company, setCompany] = useState('')
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { supabase.from('db_company').select('company_name').order('id').limit(1).maybeSingle().then(({ data }) => setCompany(data?.company_name ?? '')) }, [])

  // "Print labels" from a purchase: one label per unit bought
  useEffect(() => {
    if (!purchaseId) return
    ;(async () => {
      const { data: lines, error: e } = await supabase.from('db_purchaseitems').select('item_id, purchase_qty').eq('purchase_id', purchaseId)
      if (e) return setError(e.message)
      const ids = (lines ?? []).map((l) => l.item_id as number)
      if (!ids.length) return
      const { data: items } = await supabase.from('db_items').select('id, item_name, item_code, custom_barcode, sales_price').in('id', ids)
      const by = new Map(((items ?? []) as Row[]).map((i) => [i.id, i]))
      const merged = new Map<number, Entry>()
      for (const l of lines ?? []) {
        const it = by.get(l.item_id)
        if (!it) continue
        const e0 = merged.get(it.id)
        const qty = Math.max(1, Math.round(Number(l.purchase_qty) || 1))
        merged.set(it.id, e0 ? { ...e0, qty: e0.qty + qty } : { id: it.id, name: it.item_name, code: it.custom_barcode || it.item_code, price: Number(it.sales_price) || 0, qty })
      }
      setEntries([...merged.values()])
    })()
  }, [purchaseId])

  const search = async (term: string): Promise<PickerOption[]> => {
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    let query = supabase.from('db_items').select('id, item_name, item_code, custom_barcode, sales_price').eq('status', 1).order('item_name').limit(20)
    if (t) query = query.or(`item_name.ilike.%${t}%,item_code.ilike.%${t}%,custom_barcode.ilike.%${t}%`)
    const { data } = await query
    return ((data ?? []) as Row[]).map((r) => ({ id: r.id, label: r.item_name, sub: r.custom_barcode || r.item_code, data: r }))
  }

  function add(o: PickerOption | null) {
    const r = o?.data as Row | undefined
    if (!r) return
    setEntries((es) => (es.some((e) => e.id === r.id) ? es.map((e) => (e.id === r.id ? { ...e, qty: e.qty + 1 } : e)) : [...es, { id: r.id, name: r.item_name, code: r.custom_barcode || r.item_code, price: Number(r.sales_price) || 0, qty: 1 }]))
    setPreview(false)
  }

  const total = entries.reduce((s, e) => s + e.qty, 0)
  const tooMany = total > MAX_LABELS
  const labels = useMemo(() => entries.flatMap((e) => Array.from({ length: Math.min(e.qty, MAX_LABELS) }, (_, i) => ({ ...e, key: `${e.id}-${i}` }))).slice(0, MAX_LABELS), [entries])

  return (
    <div className="mx-auto max-w-5xl">
      <div className="no-print"><PageHeader title="Print Labels" subtitle="Barcode labels with the item name and price, for roll or sheet printers." /></div>

      <Card className="no-print mb-5 p-5 sm:p-6">
        {error && <div className="mb-4"><Alert>{error}</Alert></div>}
        <div className="max-w-xl">
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Add an item (name, item code or barcode)</p>
          <AsyncPicker value={null} onPick={add} search={search} placeholder="Search items…" />
        </div>

        <div className="mt-5 overflow-hidden rounded-xl border border-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2.5 font-medium">Item</th><th className="px-4 py-2.5 font-medium">Barcode</th><th className="w-32 px-4 py-2.5 text-right font-medium">Labels</th><th className="w-12" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {entries.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">Search for the items you want labels for.</td></tr>}
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{e.name}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{e.code}</td>
                  <td className="px-4 py-2"><input type="number" min="1" max={MAX_LABELS} className={`${inputCls} text-right`} value={e.qty} onChange={(ev) => { setEntries((es) => es.map((x) => (x.id === e.id ? { ...x, qty: Math.max(1, Math.floor(Number(ev.target.value) || 1)) } : x))); setPreview(false) }} aria-label={`Labels for ${e.name}`} /></td>
                  <td className="px-2"><button onClick={() => { setEntries((es) => es.filter((x) => x.id !== e.id)); setPreview(false) }} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove"><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <label className="block text-sm"><span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-slate-400">Label size</span>
              <select className={`${inputCls} !w-auto`} value={size} onChange={(e) => { setSize(e.target.value as Size); setPreview(false) }}>
                <option value="roll">Roll labels, 2.5 × 1 in (one per page)</option><option value="sheet">A4 sheet (labels flow in a grid)</option>
              </select></label>
            <label className="flex items-center gap-2 pb-2.5 text-sm text-slate-700"><input type="checkbox" checked={showName} onChange={(e) => setShowName(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Shop name</label>
            <label className="flex items-center gap-2 pb-2.5 text-sm text-slate-700"><input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Price</label>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-slate-500">Total labels: <b className={tooMany ? 'text-red-600' : 'text-slate-900'}>{total}</b></span>
            <Button variant="secondary" onClick={() => setPreview(true)} disabled={!entries.length || tooMany}><Eye className="h-4 w-4" /> Preview</Button>
            <Button onClick={() => { setPreview(true); setTimeout(() => window.print(), 300) }} disabled={!entries.length || tooMany}><Printer className="h-4 w-4" /> Print</Button>
          </div>
        </div>
        {tooMany && <p className="mt-3 text-sm text-red-600">That is more than {MAX_LABELS} labels at once. Print in smaller batches.</p>}
      </Card>

      {preview && labels.length > 0 && (
        <>
          <style>{size === 'roll' ? '@page { size: 2.5in 1in; margin: 0; }' : '@page { size: A4; margin: 10mm; }'}</style>
          <div className="labels-area rounded-2xl bg-white p-5 shadow-card print:p-0 print:shadow-none">
            <p className="no-print mb-3 text-sm text-slate-500">Preview · {labels.length} label{labels.length === 1 ? '' : 's'}</p>
            <div className={size === 'roll' ? 'flex flex-col items-center gap-3 print:block print:gap-0' : 'flex flex-wrap gap-2 print:gap-1'}>
              {labels.map((l) => (
                <div key={l.key} className={`keep-white overflow-hidden border border-dotted border-slate-300 bg-white text-center text-black print:border-0 ${size === 'roll' ? 'h-[1in] w-[2.5in] break-after-page print:break-after-page' : 'h-[1in] w-[2.5in]'}`}>
                  <div className="flex h-full flex-col items-center justify-center px-1.5 leading-tight">
                    {showName && company && <b className="w-full truncate text-[10px] uppercase">{company}</b>}
                    <span className="w-full truncate text-[11px]">{l.name}</span>
                    {showPrice && <span className="text-[11px]"><b>Price:</b> {site.money(l.price)}</span>}
                    <Barcode value={l.code} height={22} className="mt-0.5 max-h-[0.42in] w-full" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
