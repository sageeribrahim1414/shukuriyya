import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ImagePlus, Save, Trash2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { useLookups } from '../../lib/useLookups'
import { removeImage, uploadImage } from '../../lib/images'
import { useAuth } from '../../auth/useAuth'
import { useToast } from '../../components/toast'
import { Alert, Button, Card, Field, PageHeader, inputCls } from '../../components/ui'
import { FullScreenLoader } from '../../components/Brand'

interface Form {
  item_name: string; custom_barcode: string; sku: string; hsn: string; description: string
  category_id: string; brand_id: string; unit_id: string; alert_qty: string; lot_number: string; expire_date: string
  price: string; tax_id: string; tax_type: 'Exclusive' | 'Inclusive'; profit_margin: string; sales_price: string
  discount_type: 'Percentage' | 'Fixed'; discount: string; status: number
}
const blank: Form = {
  item_name: '', custom_barcode: '', sku: '', hsn: '', description: '', category_id: '', brand_id: '', unit_id: '', alert_qty: '', lot_number: '', expire_date: '',
  price: '', tax_id: '', tax_type: 'Exclusive', profit_margin: '', sales_price: '', discount_type: 'Percentage', discount: '', status: 1,
}
const num = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? 0 : Number(v))
const r2 = (n: number) => Math.round(n * 100) / 100

export default function ItemForm() {
  const { id } = useParams()
  const itemId = id ? Number(id) : null
  const isNew = itemId == null
  const { can } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const lookups = useLookups()
  const fileRef = useRef<HTMLInputElement>(null)

  const [loading, setLoading] = useState(!isNew)
  const [f, setF] = useState<Form>(blank)
  const [code, setCode] = useState('')
  const [stock, setStock] = useState<number | null>(null)
  const [entries, setEntries] = useState<Row[]>([])
  const [newStock, setNewStock] = useState('')
  const [note, setNote] = useState('')
  const [image, setImage] = useState<string | null>(null)
  const [oldImage, setOldImage] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function loadEntries(item: number) {
    const { data } = await supabase.from('db_stockentry').select('id, entry_date, qty, note').eq('item_id', item).order('id', { ascending: false }).limit(200)
    setEntries((data ?? []) as Row[])
    const s = await supabase.from('db_items').select('stock').eq('id', item).maybeSingle()
    if (s.data) setStock(Number(s.data.stock ?? 0))
  }

  useEffect(() => {
    if (itemId == null) return
    let alive = true
    supabase.from('db_items').select('*').eq('id', itemId).maybeSingle().then(({ data, error: err }) => {
      if (!alive) return
      if (err || !data) { setError(err?.message ?? 'Item not found.'); setLoading(false); return }
      const s = (v: unknown) => (v == null ? '' : String(v))
      setF({
        item_name: s(data.item_name), custom_barcode: s(data.custom_barcode), sku: s(data.sku), hsn: s(data.hsn), description: s(data.description),
        category_id: s(data.category_id), brand_id: data.brand_id ? s(data.brand_id) : '', unit_id: s(data.unit_id), alert_qty: s(data.alert_qty),
        lot_number: s(data.lot_number), expire_date: s(data.expire_date), price: s(data.price), tax_id: s(data.tax_id),
        tax_type: data.tax_type === 'Inclusive' ? 'Inclusive' : 'Exclusive', profit_margin: s(data.profit_margin), sales_price: s(data.sales_price),
        discount_type: data.discount_type === 'Fixed' ? 'Fixed' : 'Percentage', discount: s(data.discount), status: data.status ?? 1,
      })
      setCode(s(data.item_code)); setImage(data.item_image ?? null); setOldImage(data.item_image ?? null)
      setLoading(false)
      void loadEntries(itemId)
    })
    return () => { alive = false }
  }, [itemId])

  const rate = useMemo(() => Number(lookups.taxes.find((t) => String(t.id) === f.tax_id)?.tax ?? 0), [lookups.taxes, f.tax_id])
  const purchasePrice = f.tax_type === 'Inclusive' ? num(f.price) : r2(num(f.price) * (1 + rate / 100))
  const finalPrice = f.tax_type === 'Inclusive' ? num(f.sales_price) : r2(num(f.sales_price) * (1 + rate / 100))

  // Price, margin and sales price move together, exactly like the original form.
  const setPrice = (price: string) => {
    const p = num(price)
    setF((x) => ({ ...x, price, sales_price: x.profit_margin !== '' ? String(r2(p + (num(x.profit_margin) / 100) * p)) : x.sales_price }))
  }
  const setMargin = (m: string) => setF((x) => ({ ...x, profit_margin: m, sales_price: String(r2(num(x.price) + (num(m) / 100) * num(x.price))) }))
  const setSales = (sp: string) => setF((x) => {
    const p = num(x.price)
    return { ...x, sales_price: sp, profit_margin: p > 0 ? String(r2(((num(sp) - p) / p) * 100)) : x.profit_margin }
  })
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))

  async function pickImage(file: File | undefined) {
    if (!file) return
    setUploading(true)
    setError(null)
    try { setImage(await uploadImage('items', file)) } catch (e) { setError((e as Error).message) }
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ''
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!f.item_name.trim()) return setError('Enter the item name.')
    if (num(f.price) < 0 || num(f.sales_price) < 0) return setError('Prices cannot be negative.')
    if (newStock.trim() !== '' && !/^-?\d+$/.test(newStock.trim())) return setError('Opening stock / adjustment must be a whole number (use a minus sign to take stock away).')
    setBusy(true)
    const payload = {
      item_name: f.item_name, custom_barcode: f.custom_barcode, sku: f.sku, hsn: f.hsn, description: f.description,
      category_id: f.category_id, brand_id: f.brand_id, unit_id: f.unit_id, alert_qty: f.alert_qty, lot_number: f.lot_number, expire_date: f.expire_date,
      price: f.price || '0', tax_id: f.tax_id, tax_type: f.tax_type, profit_margin: f.profit_margin, sales_price: f.sales_price || f.price || '0',
      discount_type: f.discount_type, discount: f.discount || '0', status: String(f.status), item_image: image ?? '',
    }
    const { data, error: err } = await supabase.rpc('save_item', { p_id: itemId, p: payload, p_new_stock: newStock.trim() === '' ? 0 : Number(newStock), p_note: note })
    setBusy(false)
    if (err) { setError(err.message); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    if (oldImage && oldImage !== image) void removeImage(oldImage)
    toast(isNew ? 'Item added' : 'Item saved')
    if (isNew && data) navigate(`/items/${data}`, { replace: true })
    else navigate('/items')
  }

  async function dropEntry(entry: Row) {
    if (!window.confirm(`Remove this stock entry (${entry.qty})? Stock will be recalculated.`)) return
    const { error: err } = await supabase.rpc('delete_stock_entry', { p_entry_id: entry.id })
    if (err) return toast(err.message, 'error')
    toast('Stock entry removed')
    if (itemId != null) void loadEntries(itemId)
  }

  const allowed = isNew ? can('items_add') : can('items_edit')
  if (loading) return <FullScreenLoader />
  if (!allowed && !isNew) return <Alert>You don't have permission to edit items.</Alert>

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-5xl pb-24">
      <Link to="/items" className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" /> Back to items</Link>
      <PageHeader title={isNew ? 'New item' : `Edit item${code ? ` · ${code}` : ''}`} subtitle="Prices are worked out for you from the cost, margin and tax." />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="grid gap-5 lg:grid-cols-[1fr_18rem]">
        <div className="space-y-5">
          <Card className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
            <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">Basic details</h3>
            <div className="sm:col-span-2"><Field label="Item name" required><input className={inputCls} value={f.item_name} maxLength={100} autoFocus={isNew} onChange={set('item_name')} /></Field></div>
            <Field label="Category">
              <select className={inputCls} value={f.category_id} onChange={set('category_id')}>
                <option value="">None</option>{lookups.categories.filter((c) => c.status !== 0 || String(c.id) === f.category_id).map((c) => <option key={c.id} value={c.id}>{c.category_name}</option>)}
              </select>
            </Field>
            <Field label="Brand">
              <select className={inputCls} value={f.brand_id} onChange={set('brand_id')}>
                <option value="">None</option>{lookups.brands.filter((b) => b.status !== 0 || String(b.id) === f.brand_id).map((b) => <option key={b.id} value={b.id}>{b.brand_name}</option>)}
              </select>
            </Field>
            <Field label="Unit">
              <select className={inputCls} value={f.unit_id} onChange={set('unit_id')}>
                <option value="">None</option>{lookups.units.filter((u) => u.status !== 0 || String(u.id) === f.unit_id).map((u) => <option key={u.id} value={u.id}>{u.unit_name}</option>)}
              </select>
            </Field>
            <Field label="Alert quantity" hint="Flag the item as low when stock falls to this."><input type="number" min="0" className={inputCls} value={f.alert_qty} onChange={set('alert_qty')} /></Field>
            <Field label="Barcode"><input className={inputCls} value={f.custom_barcode} maxLength={100} onChange={set('custom_barcode')} /></Field>
            <Field label="SKU"><input className={inputCls} value={f.sku} maxLength={50} onChange={set('sku')} /></Field>
            <Field label="HSN / tax code"><input className={inputCls} value={f.hsn} maxLength={50} onChange={set('hsn')} /></Field>
            <Field label="Lot number"><input className={inputCls} value={f.lot_number} maxLength={50} onChange={set('lot_number')} /></Field>
            <Field label="Expiry date"><input type="date" className={inputCls} value={f.expire_date} onChange={set('expire_date')} /></Field>
            <div className="sm:col-span-2"><Field label="Description"><textarea className={inputCls} rows={2} value={f.description} onChange={set('description')} /></Field></div>
          </Card>

          <Card className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
            <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">Pricing</h3>
            <Field label="Price (cost, before tax)" required><input type="number" step="any" min="0" className={inputCls} value={f.price} onChange={(e) => setPrice(e.target.value)} /></Field>
            <Field label="Tax">
              <select className={inputCls} value={f.tax_id} onChange={set('tax_id')}>
                <option value="">No tax</option>{lookups.taxes.filter((t) => t.status !== 0 || String(t.id) === f.tax_id).map((t) => <option key={t.id} value={t.id}>{t.tax_name} ({Number(t.tax).toFixed(2)}%)</option>)}
              </select>
            </Field>
            <Field label="Tax type" hint={f.tax_type === 'Inclusive' ? 'Prices already include the tax.' : 'Tax is added on top of the prices.'}>
              <select className={inputCls} value={f.tax_type} onChange={set('tax_type')}><option value="Exclusive">Exclusive (added on top)</option><option value="Inclusive">Inclusive (already included)</option></select>
            </Field>
            <Field label="Purchase price (with tax)"><input className={`${inputCls} bg-slate-50`} value={purchasePrice.toFixed(2)} readOnly tabIndex={-1} /></Field>
            <Field label="Profit margin (%)"><input type="number" step="any" className={inputCls} value={f.profit_margin} onChange={(e) => setMargin(e.target.value)} /></Field>
            <Field label="Sales price (before tax)"><input type="number" step="any" min="0" className={inputCls} value={f.sales_price} onChange={(e) => setSales(e.target.value)} /></Field>
            <Field label="Discount type">
              <select className={inputCls} value={f.discount_type} onChange={set('discount_type')}><option value="Percentage">Percentage (%)</option><option value="Fixed">Fixed amount</option></select>
            </Field>
            <Field label="Discount"><input type="number" step="any" min="0" className={inputCls} value={f.discount} onChange={set('discount')} /></Field>
            <div className="rounded-xl bg-brand-50 px-4 py-3 sm:col-span-2">
              <p className="text-xs font-medium uppercase tracking-wide text-brand-700">Final selling price</p>
              <p className="text-2xl font-semibold tabular-nums text-brand-800">{finalPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <h3 className="text-sm font-semibold text-slate-900">Stock</h3>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {!isNew && <Field label="Current stock"><input className={`${inputCls} bg-slate-50 font-semibold`} value={stock ?? '…'} readOnly tabIndex={-1} /></Field>}
              <Field label={isNew ? 'Opening stock' : 'Add / remove stock'} hint={isNew ? 'How many you already have.' : 'Use a minus sign (e.g. -5) to take stock away.'}>
                <input type="text" inputMode="numeric" className={inputCls} value={newStock} onChange={(e) => setNewStock(e.target.value)} placeholder="0" />
              </Field>
              <div className="sm:col-span-2"><Field label="Note"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Stock count correction" /></Field></div>
            </div>
            <p className="mt-3 text-xs text-slate-500">Stock also changes automatically with purchases, sales and returns.</p>

            {entries.length > 0 && (
              <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 text-right font-medium">Quantity</th><th className="px-4 py-2 font-medium">Note</th><th /></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((en) => (
                      <tr key={en.id}>
                        <td className="px-4 py-2">{en.entry_date}</td>
                        <td className={`px-4 py-2 text-right tabular-nums ${en.qty < 0 ? 'text-red-600' : ''}`}>{en.qty > 0 ? '+' : ''}{en.qty}</td>
                        <td className="px-4 py-2 text-slate-500">{en.note || '—'}</td>
                        <td className="px-2 py-2 text-right">{can('items_edit') && <button type="button" onClick={() => dropEntry(en)} className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove stock entry"><Trash2 className="h-4 w-4" /></button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <aside className="space-y-5">
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Picture</h3>
            {image ? (
              <div className="relative">
                <img src={image} alt="" className="aspect-square w-full rounded-xl border border-slate-200 object-cover" />
                <button type="button" onClick={() => setImage(null)} className="absolute right-2 top-2 rounded-full bg-white/90 p-1.5 text-slate-600 shadow hover:text-red-600" aria-label="Remove picture"><X className="h-4 w-4" /></button>
              </div>
            ) : (
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 text-sm text-slate-500 hover:border-brand-300 hover:bg-brand-50/40 disabled:opacity-60">
                <ImagePlus className="h-7 w-7" />{uploading ? 'Uploading…' : 'Add a picture'}
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
            {image && <button type="button" onClick={() => fileRef.current?.click()} className="mt-3 text-sm font-medium text-brand-700 hover:text-brand-800">Replace picture</button>}
          </Card>
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Status</h3>
            <label className="flex items-center gap-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={f.status !== 0} onChange={(e) => setF({ ...f, status: e.target.checked ? 1 : 0 })} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Active (can be sold)
            </label>
          </Card>
        </aside>
      </div>

      <div className="no-print fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:left-64">
        <div className="mx-auto flex max-w-5xl items-center justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => navigate('/items')}>Cancel</Button>
          <Button type="submit" busy={busy || uploading}><Save className="h-4 w-4" /> {isNew ? 'Add item' : 'Save changes'}</Button>
        </div>
      </div>
    </form>
  )
}
