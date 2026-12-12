import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Clock, Minus, PauseCircle, Plus, Printer, Search, ShoppingCart, Trash2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { calcLine, calcTotals, toNum, type DiscType, type TaxType } from '../../lib/money'
import { usePaymentTypes } from '../../lib/usePaymentTypes'
import { useAuth } from '../../auth/useAuth'
import { useSite } from '../../site/siteContext'
import { useToast } from '../../components/toast'
import { AsyncPicker, type PickerOption } from '../../components/AsyncPicker'
import { Alert, Button, ConfirmDialog, Modal, inputCls } from '../../components/ui'
import { Spinner } from '../../components/Brand'
import { printInFrame } from '../print/PrintPage'
import { printPath } from '../docs/printLinks'

interface Cart { key: string; item_id: number; name: string; stock: number; qty: number; price: number; tax_id: string; tax_type: TaxType; disc_type: DiscType; disc_input: number; image: string | null }
interface Pay { amount: string; payment_type: string }

let k = 0

export default function Pos() {
  const { can } = useAuth()
  const site = useSite()
  const toast = useToast()
  const types = usePaymentTypes()
  const searchRef = useRef<HTMLInputElement>(null)

  const [items, setItems] = useState<Row[]>([])
  const [cats, setCats] = useState<Row[]>([])
  const [taxes, setTaxes] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [term, setTerm] = useState('')
  const [cat, setCat] = useState<number | null>(null)
  const [cart, setCart] = useState<Cart[]>([])
  const [custId, setCustId] = useState<number>(1)
  const [custName, setCustName] = useState('')
  const [discInput, setDiscInput] = useState('')
  const [discType, setDiscType] = useState<'in_fixed' | 'in_percentage'>('in_percentage')
  const [holdId, setHoldId] = useState<number | null>(null)
  const [showPay, setShowPay] = useState(false)
  const [showHolds, setShowHolds] = useState(false)
  const [holds, setHolds] = useState<Row[] | null>(null)
  const [pays, setPays] = useState<Pay[]>([{ amount: '', payment_type: '' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [autoPrint, setAutoPrint] = useState(() => { try { return localStorage.getItem('pos_autoprint') !== '0' } catch { return true } })
  const [done, setDone] = useState<{ id: number; code: string; grand_total: number; paid_amount: number; change_return: number } | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  // catalogue
  useEffect(() => {
    let alive = true
    Promise.all([
      supabase.from('db_items').select('id, item_name, item_code, custom_barcode, category_id, stock, sales_price, final_price, tax_id, tax_type, discount_type, discount, item_image').neq('status', 0).order('item_name').limit(1000),
      supabase.from('db_category').select('id, category_name').neq('status', 0).order('category_name').limit(200),
      supabase.from('db_tax').select('id, tax, status').limit(500),
      supabase.from('db_customers').select('customer_name').eq('id', 1).maybeSingle(),
    ]).then(([a, b, c, d]) => {
      if (!alive) return
      setItems((a.data ?? []) as Row[]); setCats((b.data ?? []) as Row[]); setTaxes((c.data ?? []) as Row[]); setCustName(d.data?.customer_name ?? 'Walk-in customer'); setLoading(false)
    })
    return () => { alive = false }
  }, [])
  useEffect(() => { if (types.length && !pays[0].payment_type) setPays((p) => p.map((x, i) => (i === 0 ? { ...x, payment_type: types[0] } : x))) }, [types]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { searchRef.current?.focus() }, [loading])

  const rateOf = useCallback((id: string) => (site.taxDisabled || !id ? 0 : toNum(taxes.find((t) => String(t.id) === id)?.tax)), [taxes, site.taxDisabled])

  const shown = useMemo(() => {
    const t = term.trim().toLowerCase()
    return items.filter((i) => (cat == null || i.category_id === cat) && (!t || [i.item_name, i.item_code, i.custom_barcode].some((v) => String(v ?? '').toLowerCase().includes(t))))
  }, [items, term, cat])

  function add(it: Row) {
    setCart((c) => {
      const found = c.find((l) => l.item_id === it.id)
      if (found) return c.map((l) => (l.key === found.key ? { ...l, qty: l.qty + 1 } : l))
      return [...c, {
        key: `c${++k}`, item_id: it.id, name: it.item_name, stock: Number(it.stock ?? 0), qty: 1, price: Number(it.sales_price ?? 0), tax_id: site.taxDisabled || it.tax_id == null ? '' : String(it.tax_id),
        tax_type: it.tax_type === 'Inclusive' ? 'Inclusive' : 'Exclusive', disc_type: it.discount_type === 'Fixed' ? 'Fixed' : 'Percentage', disc_input: toNum(it.discount), image: it.item_image ?? null,
      }]
    })
  }
  const setLine = (key: string, p: Partial<Cart>) => setCart((c) => c.map((l) => (l.key === key ? { ...l, ...p } : l)))

  // scanner / Enter: add the exact code match, else the only visible item
  function onSearchEnter() {
    const t = term.trim().toLowerCase()
    const exact = items.find((i) => String(i.item_code ?? '').toLowerCase() === t || String(i.custom_barcode ?? '').toLowerCase() === t)
    const pick = exact ?? (shown.length === 1 ? shown[0] : null)
    if (pick) { add(pick); setTerm('') }
  }

  const calc = useMemo(() => {
    const rows = cart.map((l) => calcLine({ qty: l.qty, price: l.price, taxRate: rateOf(l.tax_id), taxType: l.tax_type, discType: l.disc_type, discInput: l.disc_input }))
    const subtotal = rows.reduce((a, r) => a + r.total, 0)
    const t = calcTotals({ subtotal, ocInput: 0, ocRate: 0, discInput: toNum(discInput), discType, round: site.roundOff })
    return { rows, subtotal, ...t }
  }, [cart, discInput, discType, rateOf, site.roundOff])

  const paid = pays.reduce((a, p) => a + toNum(p.amount), 0)
  const change = Math.max(0, paid - calc.grand)
  const balance = Math.max(0, calc.grand - paid)

  const searchCustomers = useCallback(async (t0: string): Promise<PickerOption[]> => {
    const t = t0.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    let q = supabase.from('db_customers').select('id, customer_name, customer_code, mobile').neq('status', 0).order('customer_name').limit(20)
    if (t) q = q.or(`customer_name.ilike.%${t}%,customer_code.ilike.%${t}%,mobile.ilike.%${t}%`)
    const { data } = await q
    return ((data ?? []) as Row[]).map((r) => ({ id: r.id, label: r.customer_name, sub: r.mobile || r.customer_code }))
  }, [])

  const payload = () => ({
    mode: 'pos', id: null, hold_id: holdId, customer_id: custId, discount_to_all_input: discInput, discount_to_all_type: discType,
    items: cart.map((l) => ({ item_id: l.item_id, qty: l.qty, price: l.price, tax_id: l.tax_id, tax_type: l.tax_type, discount_type: l.disc_type, discount_input: l.disc_input })),
  })

  function openPay() {
    if (!cart.length) return
    setError(null)
    setPays([{ amount: String(calc.grand), payment_type: types[0] ?? '' }])
    setShowPay(true)
  }

  async function complete() {
    setError(null)
    setBusy(true)
    const { data, error: err } = await supabase.rpc('save_sale', { p: { ...payload(), payments: pays.filter((p) => toNum(p.amount) > 0) } })
    setBusy(false)
    if (err) return setError(err.message)
    setShowPay(false)
    setDone(data as typeof done)
    // the receipt (paper size chosen in Settings) prints by itself, like the original POS (switch off in the payment box if the till has no printer)
    if (autoPrint && (data as { id?: number } | null)?.id) printInFrame(printPath('sale', (data as { id: number }).id, true))
    // refresh stock figures shown on the tiles
    supabase.from('db_items').select('id, stock').in('id', cart.map((l) => l.item_id)).then(({ data: s }) => {
      if (s) setItems((all) => all.map((i) => { const n = s.find((x) => x.id === i.id); return n ? { ...i, stock: n.stock } : i }))
    })
  }

  async function hold() {
    if (!cart.length) return
    setBusy(true)
    const { error: err } = await supabase.rpc('save_hold', { p: { ...payload(), id: holdId } })
    setBusy(false)
    if (err) return toast(err.message, 'error')
    toast('Invoice put on hold')
    reset()
  }

  async function openHolds() {
    setShowHolds(true); setHolds(null)
    const { data } = await supabase.from('db_hold').select('*').order('id', { ascending: false }).limit(100)
    const ids = [...new Set((data ?? []).map((h) => h.customer_id as number))]
    const { data: cs } = ids.length ? await supabase.from('db_customers').select('id, customer_name').in('id', ids) : { data: [] as Row[] }
    setHolds((data ?? []).map((h) => ({ ...h, customer: cs?.find((c) => c.id === h.customer_id)?.customer_name ?? '' })))
  }

  async function recall(h: Row) {
    const { data: ls } = await supabase.from('db_holditems').select('*').eq('hold_id', h.id).order('id')
    const ids = (ls ?? []).map((l) => l.item_id as number)
    const { data: its } = ids.length ? await supabase.from('db_items').select('id, item_name, stock, item_image').in('id', ids) : { data: [] as Row[] }
    setCart((ls ?? []).map((l) => {
      const it = its?.find((x) => x.id === l.item_id)
      return { key: `c${++k}`, item_id: l.item_id, name: it?.item_name ?? `#${l.item_id}`, stock: Number(it?.stock ?? 0), qty: Number(l.sales_qty), price: Number(l.price_per_unit), tax_id: l.tax_id != null && !site.taxDisabled ? String(l.tax_id) : '',
        tax_type: l.tax_type === 'Inclusive' ? 'Inclusive' : 'Exclusive', disc_type: l.discount_type === 'Fixed' ? 'Fixed' : 'Percentage', disc_input: toNum(l.discount_input), image: it?.item_image ?? null }
    }))
    setCustId(h.customer_id); setCustName(h.customer || ''); setHoldId(h.id)
    setDiscInput(h.discount_to_all_input != null ? String(h.discount_to_all_input) : ''); setDiscType(h.discount_to_all_type === 'in_fixed' ? 'in_fixed' : 'in_percentage')
    setShowHolds(false)
  }

  async function dropHold(h: Row) {
    const { error: err } = await supabase.from('db_hold').delete().eq('id', h.id)
    if (err) return toast(err.message, 'error')
    setHolds((hs) => (hs ?? []).filter((x) => x.id !== h.id))
  }

  function reset() {
    setCart([]); setDiscInput(''); setHoldId(null); setCustId(1); setDone(null); setError(null); setPays([{ amount: '', payment_type: types[0] ?? '' }])
    supabase.from('db_customers').select('customer_name').eq('id', 1).maybeSingle().then(({ data }) => setCustName(data?.customer_name ?? 'Walk-in customer'))
    setTimeout(() => searchRef.current?.focus(), 50)
  }

  if (loading) return <div className="flex justify-center py-20 text-brand-500"><Spinner className="h-8 w-8" /></div>
  const qtyCount = cart.reduce((a, l) => a + l.qty, 0)

  return (
    <div className="mx-auto grid max-w-[90rem] gap-5 lg:grid-cols-[1fr_26rem]">
      {/* ---------------- items ---------------- */}
      <section className="min-w-0">
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
          <input ref={searchRef} value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSearchEnter() } }}
            placeholder="Search items, or scan a barcode and press Enter…" className={`${inputCls} !rounded-2xl !py-3.5 pl-11 text-base shadow-card`} />
        </div>
        <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
          <Chip active={cat == null} onClick={() => setCat(null)}>All</Chip>
          {cats.map((c) => <Chip key={c.id} active={cat === c.id} onClick={() => setCat(c.id)}>{c.category_name}</Chip>)}
        </div>
        {shown.length === 0 ? <p className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-14 text-center text-sm text-slate-500">No items match.</p> : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {shown.map((i) => {
              const inCart = cart.find((l) => l.item_id === i.id)
              const low = Number(i.stock ?? 0) <= 0
              return (
                <button key={i.id} onClick={() => add(i)} className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-white text-left shadow-card transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-pop focus:outline-none focus:ring-4 focus:ring-brand-100 ${inCart ? 'border-brand-400' : 'border-transparent'}`}>
                  {i.item_image ? <img src={i.item_image} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" /> : <span className="flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 text-3xl font-semibold text-brand-300">{String(i.item_name ?? '?').charAt(0).toUpperCase()}</span>}
                  <span className="flex flex-1 flex-col gap-1 p-3">
                    <span className="line-clamp-2 text-sm font-medium leading-snug text-slate-900">{i.item_name}</span>
                    <span className="mt-auto flex items-center justify-between">
                      <span className="text-sm font-semibold tabular-nums text-brand-700">{site.money(i.final_price)}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[0.68rem] font-medium ${low ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>{Number(i.stock ?? 0)} in stock</span>
                    </span>
                  </span>
                  {inCart && <span className="absolute right-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-semibold text-white shadow">{inCart.qty}</span>}
                </button>
              )
            })}
          </div>
        )}
      </section>

      {/* ---------------- cart ---------------- */}
      <aside className="flex h-fit flex-col rounded-[var(--radius-card)] bg-white shadow-card lg:sticky lg:top-24 lg:max-h-[calc(100vh-7.5rem)]">
        <div className="space-y-3 border-b border-slate-100 p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><ShoppingCart className="h-4 w-4 text-brand-600" /> Current sale {qtyCount > 0 && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700">{qtyCount}</span>}</h2>
            <button onClick={openHolds} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"><Clock className="h-3.5 w-3.5" /> Held invoices</button>
          </div>
          <AsyncPicker value={custId} valueLabel={custName} search={searchCustomers} onPick={(o) => { if (o) { setCustId(o.id); setCustName(o.label) } }} placeholder="Customer" />
          {holdId && <p className="text-xs text-amber-700">Continuing a held invoice. It is removed from the hold list when you finish the sale.</p>}
        </div>

        <div className="min-h-[8rem] flex-1 divide-y divide-slate-100 overflow-y-auto">
          {cart.length === 0 && <p className="px-4 py-12 text-center text-sm text-slate-400">Tap an item to start a sale.</p>}
          {cart.map((l, i) => (
            <div key={l.key} className="px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium leading-snug text-slate-900">{l.name}</p>
                <button onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))} className="rounded-lg p-1 text-slate-300 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${l.name}`}><X className="h-4 w-4" /></button>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <div className="flex items-center rounded-xl border border-slate-200">
                  <button onClick={() => setLine(l.key, { qty: Math.max(1, l.qty - 1) })} className="p-2 text-slate-500 hover:text-slate-900" aria-label="Less"><Minus className="h-3.5 w-3.5" /></button>
                  <input type="number" min="0" step="any" value={l.qty} onChange={(e) => setLine(l.key, { qty: toNum(e.target.value) })} className="w-14 bg-transparent text-center text-sm font-medium outline-none" aria-label="Quantity" />
                  <button onClick={() => setLine(l.key, { qty: l.qty + 1 })} className="p-2 text-slate-500 hover:text-slate-900" aria-label="More"><Plus className="h-3.5 w-3.5" /></button>
                </div>
                <span className="text-slate-300">×</span>
                <input type="number" min="0" step="any" value={l.price} disabled={!can('sales_edit') && !can('pos')} onChange={(e) => setLine(l.key, { price: toNum(e.target.value) })} className="w-24 rounded-xl border border-slate-200 px-2.5 py-1.5 text-right text-sm outline-none focus:border-brand-400" aria-label="Price" />
                <span className="ml-auto text-sm font-semibold tabular-nums text-slate-900">{site.money(calc.rows[i].total)}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-400">
                <span>Discount</span>
                <input type="number" min="0" step="any" value={l.disc_input || ''} placeholder="0" onChange={(e) => setLine(l.key, { disc_input: toNum(e.target.value) })} className="w-14 rounded-lg border border-slate-200 px-2 py-0.5 text-right text-xs text-slate-700 outline-none focus:border-brand-400" aria-label="Discount" />
                <select value={l.disc_type} onChange={(e) => setLine(l.key, { disc_type: e.target.value as DiscType })} className="rounded-lg border border-slate-200 px-1 py-0.5 text-xs text-slate-700 outline-none"><option value="Percentage">%</option><option value="Fixed">per unit</option></select>
                {l.qty > l.stock && <span className="ml-auto text-amber-600">only {l.stock} in stock</span>}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2.5 border-t border-slate-100 p-4">
          <div className="flex items-center justify-between text-sm"><span className="text-slate-500">Subtotal</span><span className="tabular-nums text-slate-700">{site.money(calc.subtotal)}</span></div>
          <div className="grid grid-cols-[1fr_4.5rem_5rem] items-center gap-2 text-sm">
            <span className="text-slate-500">Discount</span>
            <select className={`${inputCls} !py-1 text-xs`} value={discType} onChange={(e) => setDiscType(e.target.value as typeof discType)}><option value="in_percentage">%</option><option value="in_fixed">Fixed</option></select>
            <input type="number" min="0" step="any" className={`${inputCls} !py-1 text-right text-xs`} value={discInput} placeholder="0" onChange={(e) => setDiscInput(e.target.value)} />
          </div>
          {calc.roundOff !== 0 && <div className="flex items-center justify-between text-xs text-slate-400"><span>Rounding</span><span className="tabular-nums">{site.money(calc.roundOff)}</span></div>}
          <div className="flex items-baseline justify-between pt-1"><span className="text-sm font-semibold text-slate-900">Total</span><span className="text-3xl font-semibold tabular-nums tracking-tight text-brand-800">{site.money(calc.grand)}</span></div>
          <div className="grid grid-cols-[auto_auto_1fr] gap-2 pt-1">
            <Button variant="secondary" onClick={() => (cart.length ? setConfirmClear(true) : undefined)} disabled={!cart.length} aria-label="Clear sale"><Trash2 className="h-4 w-4" /></Button>
            <Button variant="secondary" onClick={hold} disabled={!cart.length} busy={busy}><PauseCircle className="h-4 w-4" /> Hold</Button>
            <Button onClick={openPay} disabled={!cart.length} className="!py-3 text-base">Pay {site.money(calc.grand)}</Button>
          </div>
        </div>
      </aside>

      {/* ---------------- payment ---------------- */}
      {showPay && (
        <Modal title="Take payment" onClose={() => !busy && setShowPay(false)} footer={<><Button variant="secondary" onClick={() => setShowPay(false)}>Back</Button><Button busy={busy} onClick={complete}>Complete sale</Button></>}>
          <div className="space-y-4">
            {error && <Alert>{error}</Alert>}
            <div className="rounded-2xl bg-brand-50 px-4 py-3 text-center"><p className="text-xs font-medium uppercase tracking-wide text-brand-700">Total to pay</p><p className="text-3xl font-semibold tabular-nums text-brand-800">{site.money(calc.grand)}</p></div>
            {pays.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                <select className={inputCls} value={p.payment_type} onChange={(e) => setPays((ps) => ps.map((x, j) => (j === i ? { ...x, payment_type: e.target.value } : x)))}>{types.map((t) => <option key={t}>{t}</option>)}</select>
                <input type="number" min="0" step="any" className={`${inputCls} text-right`} value={p.amount} autoFocus={i === 0} onFocus={(e) => e.target.select()} onChange={(e) => setPays((ps) => ps.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} aria-label="Amount" />
                {pays.length > 1 ? <button onClick={() => setPays((ps) => ps.filter((_, j) => j !== i))} className="rounded-lg p-2 text-slate-400 hover:text-red-600" aria-label="Remove"><X className="h-4 w-4" /></button> : <span />}
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setPays((ps) => ps.map((x, i) => (i === 0 ? { ...x, amount: String(calc.grand) } : x)))} className="rounded-full border border-slate-200 px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50">Exact</button>
              {[500, 1000, 2000, 5000].filter((n) => n >= calc.grand).slice(0, 3).map((n) => <button key={n} onClick={() => setPays((ps) => ps.map((x, i) => (i === 0 ? { ...x, amount: String(n) } : x)))} className="rounded-full border border-slate-200 px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50">{site.money(n)}</button>)}
              <button onClick={() => setPays((ps) => [...ps, { amount: String(balance || ''), payment_type: types[1] ?? types[0] ?? '' }])} className="rounded-full border border-dashed border-slate-300 px-3 py-1 text-xs font-medium text-slate-500 hover:bg-slate-50">+ Split payment</button>
            </div>
            <div className="space-y-1.5 rounded-xl bg-slate-50 p-3.5 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Received</span><span className="tabular-nums font-medium">{site.money(paid)}</span></div>
              {change > 0 && site.changeReturn && <div className="flex justify-between text-emerald-700"><span className="font-medium">Change to give</span><span className="text-lg font-semibold tabular-nums">{site.money(change)}</span></div>}
              {balance > 0 && <div className="flex justify-between text-amber-700"><span className="font-medium">Left unpaid (on account)</span><span className="font-semibold tabular-nums">{site.money(balance)}</span></div>}
            </div>
            <label className="flex items-center gap-2.5 text-sm text-slate-600"><input type="checkbox" checked={autoPrint} onChange={(e) => { setAutoPrint(e.target.checked); try { localStorage.setItem('pos_autoprint', e.target.checked ? '1' : '0') } catch { /* private window */ } }} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Print the receipt when the sale is complete</label>
            {balance > 0 && custId === 1 && <Alert tone="info">This is the walk-in customer. To leave a balance on account, choose a customer first.</Alert>}
          </div>
        </Modal>
      )}

      {/* ---------------- done ---------------- */}
      {done && (
        <Modal title="Sale complete" onClose={reset} footer={<><Button variant="secondary" onClick={() => printInFrame(printPath('sale', done.id, true))}><Printer className="h-4 w-4" /> Print receipt</Button><Button onClick={reset}>New sale</Button></>}>
          <div className="space-y-3 text-center">
            <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-500" />
            <p className="text-sm text-slate-500">Invoice <span className="font-mono font-semibold text-slate-900">{done.code}</span></p>
            <p className="text-3xl font-semibold tabular-nums text-slate-900">{site.money(done.grand_total)}</p>
            <div className="mx-auto max-w-xs space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Paid</span><span className="tabular-nums">{site.money(done.paid_amount)}</span></div>
              {done.grand_total - done.paid_amount > 0 && <div className="flex justify-between text-amber-700"><span>On account</span><span className="tabular-nums">{site.money(done.grand_total - done.paid_amount)}</span></div>}
              {done.change_return > 0 && <div className="flex justify-between text-emerald-700"><span className="font-medium">Change given</span><span className="font-semibold tabular-nums">{site.money(done.change_return)}</span></div>}
            </div>
          </div>
        </Modal>
      )}

      {/* ---------------- held invoices ---------------- */}
      {showHolds && (
        <Modal title="Held invoices" onClose={() => setShowHolds(false)} wide>
          {holds === null ? <div className="flex justify-center py-8 text-brand-500"><Spinner className="h-6 w-6" /></div> : holds.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">Nothing on hold.</p> : (
            <ul className="divide-y divide-slate-100">
              {holds.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-3 py-3">
                  <div><p className="text-sm font-medium text-slate-900">{h.customer || 'Customer'}</p><p className="text-xs text-slate-500">{h.sales_date} · {site.money(h.grand_total)}</p></div>
                  <div className="flex gap-2"><Button variant="secondary" onClick={() => dropHold(h)} className="!px-3 !py-1.5 text-xs">Delete</Button><Button onClick={() => recall(h)} className="!px-3 !py-1.5 text-xs">Recall</Button></div>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
      {confirmClear && <ConfirmDialog title="Clear this sale?" message="All items in the cart will be removed." confirmLabel="Clear" onConfirm={() => { reset(); setConfirmClear(false) }} onCancel={() => setConfirmClear(false)} />}
    </div>
  )
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition ${active ? 'bg-brand-600 text-white shadow-sm' : 'bg-white text-slate-600 shadow-card hover:bg-slate-50'}`}>{children}</button>
}
