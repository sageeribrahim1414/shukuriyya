import { useCallback, useEffect, useMemo, useState } from 'react'
import { todayLocal } from '../../lib/date'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Plus, Save, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { calcLine, calcTotals, fmtNum, toNum, type DiscType, type TaxType } from '../../lib/money'
import { usePaymentTypes } from '../../lib/usePaymentTypes'
import { useAuth } from '../../auth/useAuth'
import { useSite } from '../../site/siteContext'
import { cached } from '../../lib/cache'
import { useToast } from '../../components/toast'
import { AsyncPicker, type PickerOption } from '../../components/AsyncPicker'
import { Alert, Button, Card, Field, inputCls } from '../../components/ui'
import { FullScreenLoader } from '../../components/Brand'
import type { DocKind } from './docConfigs'

interface Line {
  key: string; item_id: number; name: string; code: string; stock: number | null
  qty: string; price: string; tax_id: string; tax_type: TaxType; disc_type: DiscType; disc_input: string; description: string
  max?: number
}
interface Pay { amount: string; payment_type: string; note: string }

let seq = 0
const newKey = () => `l${++seq}`
const today = () => todayLocal()

export default function DocumentForm({ kind }: { kind: DocKind }) {
  const { id } = useParams()
  const docId = id ? Number(id) : null
  const isNew = docId == null
  const { can } = useAuth()
  const site = useSite()
  const toast = useToast()
  const navigate = useNavigate()
  const payTypes = usePaymentTypes()
  const isReturn = Boolean(kind.linked)

  const [loading, setLoading] = useState(!isNew)
  const [taxes, setTaxes] = useState<Row[]>([])
  const [partyId, setPartyId] = useState<number | null>(kind.party.defaultId ?? null)
  const [partyLabel, setPartyLabel] = useState('')
  const [linkedId, setLinkedId] = useState<number | null>(null)
  const [linkedLabel, setLinkedLabel] = useState('')
  const [date, setDate] = useState(today())
  const [status, setStatus] = useState(kind.defaultStatus)
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [ocInput, setOcInput] = useState('')
  const [ocTax, setOcTax] = useState('')
  const [discInput, setDiscInput] = useState('')
  const [discType, setDiscType] = useState<'in_fixed' | 'in_percentage'>('in_percentage')
  const [pays, setPays] = useState<Pay[]>([{ amount: '', payment_type: '', note: '' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [smsOn, setSmsOn] = useState(false)
  const [sendSms, setSendSms] = useState(false)

  useEffect(() => { if (kind.id === 'sale' || kind.id === 'sales_return') supabase.from('db_company').select('sms_status').order('id').limit(1).maybeSingle().then(({ data }) => setSmsOn(data?.sms_status === 1)) }, [kind.id])
  useEffect(() => { void cached('taxes', async () => (await supabase.from('db_tax').select('id, tax_name, tax, status').order('id').limit(500)).data ?? []).then((data) => setTaxes(data as Row[])) }, [])
  useEffect(() => { if (payTypes.length && !pays[0].payment_type) setPays((p) => p.map((x, i) => (i === 0 ? { ...x, payment_type: payTypes[0] } : x))) }, [payTypes]) // eslint-disable-line react-hooks/exhaustive-deps
  const rateOf = useCallback((taxId: string) => (site.taxDisabled || !taxId ? 0 : toNum(taxes.find((t) => String(t.id) === taxId)?.tax)), [taxes, site.taxDisabled])

  // default walk-in customer name
  useEffect(() => {
    if (isNew && kind.party.defaultId) {
      supabase.from(kind.party.table).select(kind.party.nameCol).eq('id', kind.party.defaultId).maybeSingle().then(({ data }) => {
        if (data) setPartyLabel(String((data as unknown as Row)[kind.party.nameCol]))
      })
    }
  }, [isNew, kind])

  // ---- load an existing document for editing
  useEffect(() => {
    if (docId == null) return
    let alive = true
    ;(async () => {
      const { data: h, error: e1 } = await supabase.from(kind.header).select('*').eq('id', docId).maybeSingle()
      if (!alive) return
      if (e1 || !h) { setError(e1?.message ?? `${kind.singular} not found.`); setLoading(false); return }
      const { data: ls } = await supabase.from(kind.lines).select('*').eq(kind.fk, docId).order('id')
      const ids = [...new Set((ls ?? []).map((l) => l.item_id as number))]
      const { data: its } = ids.length ? await supabase.from('db_items').select('id, item_name, item_code, stock').in('id', ids) : { data: [] as Row[] }
      const party = await supabase.from(kind.party.table).select(kind.party.nameCol).eq('id', h[kind.party.idCol]).maybeSingle()
      if (!alive) return
      setPartyId(h[kind.party.idCol]); setPartyLabel(String((party.data as unknown as Row | null)?.[kind.party.nameCol] ?? ''))
      setDate(h[kind.dateCol] ?? today()); setStatus((kind.statusCol && h[kind.statusCol]) || kind.defaultStatus)
      setReference(h.reference_no ?? ''); setNote(h[kind.noteCol] ?? '')
      setOcInput(h.other_charges_input != null ? String(h.other_charges_input) : ''); setOcTax(h.other_charges_tax_id != null ? String(h.other_charges_tax_id) : '')
      setDiscInput(h.discount_to_all_input != null ? String(h.discount_to_all_input) : ''); setDiscType(h.discount_to_all_type === 'in_fixed' ? 'in_fixed' : 'in_percentage')
      if (kind.linked && h[kind.linked.idCol]) {
        setLinkedId(h[kind.linked.idCol])
        const { data: lk } = await supabase.from(kind.linked.table).select(kind.linked.codeCol).eq('id', h[kind.linked.idCol]).maybeSingle()
        setLinkedLabel(String((lk as unknown as Row | null)?.[kind.linked.codeCol] ?? ''))
      }
      setLines((ls ?? []).map((l) => {
        const it = (its ?? []).find((x) => x.id === l.item_id)
        return {
          key: newKey(), item_id: l.item_id, name: it?.item_name ?? `#${l.item_id}`, code: it?.item_code ?? '', stock: it ? Number(it.stock ?? 0) : null,
          qty: String(l[kind.qtyCol]), price: String(l.price_per_unit ?? 0), tax_id: l.tax_id != null ? String(l.tax_id) : '', tax_type: l.tax_type === 'Inclusive' ? 'Inclusive' : 'Exclusive',
          disc_type: l.discount_type === 'Fixed' ? 'Fixed' : 'Percentage', disc_input: l.discount_input != null ? String(l.discount_input) : '', description: l.description ?? '',
        }
      }))
      setLoading(false)
    })()
    return () => { alive = false }
  }, [docId, kind])

  // ---- searching
  const searchItems = useCallback(async (term: string): Promise<PickerOption[]> => {
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    let q = supabase.from('db_items').select('id, item_name, item_code, custom_barcode, stock').neq('status', 0).order('item_name').limit(15)
    if (t) q = q.or(`item_name.ilike.%${t}%,item_code.ilike.%${t}%,custom_barcode.ilike.%${t}%,sku.ilike.%${t}%`)
    const { data } = await q
    const rows = (data ?? []) as Row[]
    rows.sort((a, b) => Number(b.item_code === t || b.custom_barcode === t) - Number(a.item_code === t || a.custom_barcode === t)) // exact scan first
    return rows.map((r) => ({ id: r.id, label: r.item_name, sub: `${r.item_code ?? ''} · stock ${Number(r.stock ?? 0)}` }))
  }, [])

  const searchParties = useCallback(async (term: string): Promise<PickerOption[]> => {
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    const { nameCol, codeCol } = kind.party
    let q = supabase.from(kind.party.table).select(`id, ${nameCol}, ${codeCol}, mobile`).neq('status', 0).order(nameCol).limit(20)
    if (t) q = q.or(`${nameCol}.ilike.%${t}%,${codeCol}.ilike.%${t}%,mobile.ilike.%${t}%`)
    const { data } = await q
    return ((data ?? []) as unknown as Row[]).map((r) => ({ id: r.id, label: r[nameCol], sub: r.mobile || r[codeCol] }))
  }, [kind])

  const searchLinked = useCallback(async (term: string): Promise<PickerOption[]> => {
    if (!kind.linked) return []
    const L = kind.linked
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    let q = supabase.from(L.table).select(`id, ${L.codeCol}, ${L.dateCol}, grand_total, ${L.partyCol}`).order('id', { ascending: false }).limit(20)
    if (partyId != null) q = q.eq(L.partyCol, partyId)
    if (t) q = q.or(`${L.codeCol}.ilike.%${t}%,reference_no.ilike.%${t}%`)
    const { data } = await q
    return ((data ?? []) as unknown as Row[]).map((r) => ({ id: r.id, label: String(r[L.codeCol]), sub: `${r[L.dateCol] ?? ''} · ${fmtNum(r.grand_total)}`, data: r }))
  }, [kind, partyId])

  // ---- lines
  async function addItem(opt: PickerOption | null) {
    if (!opt) return
    const existing = lines.find((l) => l.item_id === opt.id && !isReturn)
    if (existing) { setLines((ls) => ls.map((l) => (l.key === existing.key ? { ...l, qty: String(toNum(l.qty) + 1) } : l))); return }
    const { data: it } = await supabase.from('db_items').select('*').eq('id', opt.id).maybeSingle()
    if (!it) return
    const price = kind.priceFrom === 'sales_price' ? it.sales_price : it.price
    setLines((ls) => [...ls, {
      key: newKey(), item_id: it.id, name: it.item_name, code: it.item_code ?? '', stock: Number(it.stock ?? 0), qty: '1', price: String(price ?? 0),
      tax_id: site.taxDisabled || it.tax_id == null ? '' : String(it.tax_id), tax_type: it.tax_type === 'Inclusive' ? 'Inclusive' : 'Exclusive',
      disc_type: it.discount_type === 'Fixed' ? 'Fixed' : 'Percentage', disc_input: kind.id === 'sale' && toNum(it.discount) > 0 ? String(it.discount) : '', description: '',
    }])
  }
  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const dropLine = (key: string) => setLines((ls) => ls.filter((l) => l.key !== key))

  // Returning against an invoice: bring in its lines, limited to what is still returnable.
  async function pickLinked(o: PickerOption | null) {
    if (!o || !kind.linked) return
    const L = kind.linked
    setLinkedId(o.id); setLinkedLabel(o.label)
    const inv = o.data as Row
    if (inv?.[L.partyCol] != null) {
      setPartyId(inv[L.partyCol])
      const p = await supabase.from(kind.party.table).select(kind.party.nameCol).eq('id', inv[L.partyCol]).maybeSingle()
      setPartyLabel(String((p.data as unknown as Row | null)?.[kind.party.nameCol] ?? ''))
    }
    const [{ data: ls }, { data: back }] = await Promise.all([
      supabase.from(L.linesTable).select('*').eq(L.linesFk, o.id).order('id'),
      supabase.from(kind.lines).select(`item_id, ${kind.qtyCol}, return_id`).eq(L.idCol, o.id),
    ])
    const returned = new Map<number, number>()
    for (const r of (back ?? []) as unknown as Row[]) if (r.return_id !== docId) returned.set(r.item_id, (returned.get(r.item_id) ?? 0) + Number(r[kind.qtyCol]))
    const sold = new Map<number, Row[]>()
    for (const l of (ls ?? []) as Row[]) sold.set(l.item_id, [...(sold.get(l.item_id) ?? []), l])
    const ids = [...sold.keys()]
    const { data: its } = ids.length ? await supabase.from('db_items').select('id, item_name, item_code, stock').in('id', ids) : { data: [] as Row[] }
    const out: Line[] = []
    for (const [itemId, rows] of sold) {
      const total = rows.reduce((a, r) => a + Number(r[L.linesQty]), 0)
      const left = total - (returned.get(itemId) ?? 0)
      if (left <= 0) continue
      const first = rows[0]
      const it = (its ?? []).find((x) => x.id === itemId)
      out.push({
        key: newKey(), item_id: itemId, name: it?.item_name ?? `#${itemId}`, code: it?.item_code ?? '', stock: it ? Number(it.stock ?? 0) : null, qty: String(left), max: left,
        price: String(first.price_per_unit ?? 0), tax_id: first.tax_id != null && !site.taxDisabled ? String(first.tax_id) : '', tax_type: first.tax_type === 'Inclusive' ? 'Inclusive' : 'Exclusive',
        disc_type: first.discount_type === 'Fixed' ? 'Fixed' : 'Percentage', disc_input: first.discount_input != null ? String(first.discount_input) : '', description: '',
      })
    }
    setLines(out)
    if (!out.length) setError('Everything on that invoice has already been returned.'); else setError(null)
  }

  // ---- totals (preview; the database recalculates on save)
  const calc = useMemo(() => {
    const rows = lines.map((l) => calcLine({ qty: toNum(l.qty), price: toNum(l.price), taxRate: rateOf(l.tax_id), taxType: l.tax_type, discType: l.disc_type, discInput: toNum(l.disc_input) }))
    const subtotal = rows.reduce((a, r) => a + r.total, 0)
    const t = calcTotals({ subtotal, ocInput: toNum(ocInput), ocRate: rateOf(ocTax), discInput: toNum(discInput), discType, round: site.roundOff })
    return { rows, subtotal, ...t }
  }, [lines, ocInput, ocTax, discInput, discType, rateOf, site.roundOff])

  const paidNow = pays.reduce((a, p) => a + toNum(p.amount), 0)
  const owed = Math.max(0, calc.grand - paidNow)

  async function save() {
    setError(null)
    if (partyId == null) return setError(`Choose a ${kind.party.noun.toLowerCase()}.`)
    if (!lines.length) return setError('Add at least one item.')
    for (const l of lines) {
      if (toNum(l.qty) <= 0) return setError(`Enter a quantity for "${l.name}".`)
      if (l.max != null && toNum(l.qty) > l.max) return setError(`You can return at most ${l.max} of "${l.name}".`)
      if (toNum(l.price) < 0) return setError(`The price of "${l.name}" cannot be negative.`)
    }
    const payload: Row = {
      id: docId, mode: 'sale', [kind.dateCol]: date, [kind.party.idCol]: partyId, reference_no: reference, [kind.noteCol]: note,
      other_charges_input: ocInput, other_charges_tax_id: ocTax, discount_to_all_input: discInput, discount_to_all_type: discType,
      items: lines.map((l) => ({ item_id: l.item_id, qty: l.qty, price: l.price, tax_id: l.tax_id, tax_type: l.tax_type, discount_type: l.disc_type, discount_input: l.disc_input, description: l.description })),
    }
    if (kind.statusCol) payload[kind.statusCol] = status
    if (kind.linked) payload[kind.linked.idCol] = linkedId
    if (isNew) payload.payments = pays.filter((p) => toNum(p.amount) > 0).map((p) => ({ amount: p.amount, payment_type: p.payment_type, note: p.note }))
    setBusy(true)
    const { data, error: err } = await supabase.rpc(kind.rpc.save, { p: payload })
    setBusy(false)
    if (err) { setError(err.message); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    const res = data as { id?: number; code?: string }
    toast(`${kind.singular} ${res?.code ?? ''} saved`)
    if (sendSms && res?.id && (kind.id === 'sale' || kind.id === 'sales_return')) {
      const { data: sms, error: smsErr } = await supabase.rpc('send_document_sms', { p_kind: kind.id, p_id: res.id })
      const out = sms as { ok?: boolean; error?: string } | null
      if (smsErr || !out?.ok) toast(`Saved, but the SMS was not sent: ${smsErr?.message ?? out?.error ?? 'unknown problem'}`, 'error')
      else toast('SMS sent to the customer')
    }
    navigate(kind.listPath)
  }

  const allowed = isNew ? can(kind.perms.add) : can(kind.perms.edit)
  if (loading) return <FullScreenLoader />
  if (!allowed) return <Alert>You don't have permission to {isNew ? 'add' : 'edit'} {kind.title.toLowerCase()}.</Alert>

  const showTax = !site.taxDisabled
  return (
    <div className="mx-auto max-w-6xl pb-28">
      <Link to={kind.listPath} className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" /> Back to {kind.title.toLowerCase()}</Link>
      <h2 className="mb-5 text-xl font-semibold tracking-tight text-slate-900">{isNew ? kind.newLabel : `Edit ${kind.singular.toLowerCase()}`}</h2>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <Card className="mb-5 grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4 sm:p-6">
        {kind.linked && (
          <div className="sm:col-span-2">
            <Field label={`${kind.linked.label} being returned (optional)`} hint="Pick it to bring in its items. Leave empty for a return with no invoice.">
              <AsyncPicker value={linkedId} valueLabel={linkedLabel} search={searchLinked} onPick={pickLinked} clearable placeholder={`Search ${kind.linked.label.toLowerCase()} number…`} disabled={!isNew && Boolean(linkedId)} />
            </Field>
          </div>
        )}
        <div className={kind.linked ? 'sm:col-span-2' : 'sm:col-span-2'}>
          <Field label={kind.party.noun} required>
            <AsyncPicker value={partyId} valueLabel={partyLabel} search={searchParties} disabled={Boolean(linkedId)}
              onPick={(o) => { setPartyId(o?.id ?? null); setPartyLabel(o?.label ?? '') }} placeholder={`Search ${kind.party.noun.toLowerCase()}…`} />
          </Field>
        </div>
        <Field label="Date" required><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {kind.statusCol && kind.statuses.length > 1 && (
          <Field label="Status"><select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>{kind.statuses.map((s) => <option key={s}>{s}</option>)}</select></Field>
        )}
        <Field label="Reference no."><input className={inputCls} value={reference} maxLength={50} onChange={(e) => setReference(e.target.value)} /></Field>
      </Card>

      <Card className="mb-5 p-5 sm:p-6">
        <h3 className="mb-3 text-sm font-semibold text-slate-900">Items</h3>
        {!(isReturn && linkedId) && (
          <div className="mb-4 max-w-xl">
            <AsyncPicker value={null} search={searchItems} onPick={addItem} placeholder="Search by name, code or scan a barcode…" />
          </div>
        )}
        {lines.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500">{isReturn ? 'Pick the invoice above, or search for the items being returned.' : 'Search for an item to add it.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="pb-2 pr-2 font-medium">Item</th><th className="pb-2 pr-2 font-medium">Qty</th><th className="pb-2 pr-2 font-medium">{kind.priceLabel}</th><th className="pb-2 pr-2 font-medium">Discount</th>
                  {showTax && <th className="pb-2 pr-2 font-medium">Tax</th>}<th className="pb-2 pr-2 text-right font-medium">Total</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {lines.map((l, i) => {
                  const over = kind.stockEffect === -1 && l.stock != null && toNum(l.qty) > l.stock
                  return (
                    <tr key={l.key}>
                      <td className="py-2.5 pr-2">
                        <p className="font-medium text-slate-900">{l.name}</p>
                        <p className="text-xs text-slate-400">{l.code}{l.stock != null && <> · stock {l.stock}</>}</p>
                        {over && <p className="mt-0.5 flex items-center gap-1 text-xs text-amber-600"><AlertTriangle className="h-3 w-3" /> Only {l.stock} in stock (you can still continue)</p>}
                        {l.max != null && <p className="text-xs text-slate-400">You can return up to {l.max}</p>}
                      </td>
                      <td className="py-2.5 pr-2"><input type="number" min="0" step="any" className={`${inputCls} w-24`} value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></td>
                      <td className="py-2.5 pr-2"><input type="number" min="0" step="any" className={`${inputCls} w-28`} value={l.price} onChange={(e) => setLine(l.key, { price: e.target.value })} /></td>
                      <td className="py-2.5 pr-2">
                        <div className="flex gap-1.5">
                          <input type="number" min="0" step="any" className={`${inputCls} w-20`} value={l.disc_input} placeholder="0" onChange={(e) => setLine(l.key, { disc_input: e.target.value })} />
                          <select className={`${inputCls} w-24`} value={l.disc_type} onChange={(e) => setLine(l.key, { disc_type: e.target.value as DiscType })}><option value="Percentage">%</option><option value="Fixed">per unit</option></select>
                        </div>
                      </td>
                      {showTax && (
                        <td className="py-2.5 pr-2">
                          <div className="flex gap-1.5">
                            <select className={`${inputCls} w-32`} value={l.tax_id} onChange={(e) => setLine(l.key, { tax_id: e.target.value })}>
                              <option value="">No tax</option>{taxes.filter((t) => t.status !== 0 || String(t.id) === l.tax_id).map((t) => <option key={t.id} value={t.id}>{t.tax_name} ({Number(t.tax)}%)</option>)}
                            </select>
                            <select className={`${inputCls} w-28`} value={l.tax_type} onChange={(e) => setLine(l.key, { tax_type: e.target.value as TaxType })}><option value="Exclusive">Added</option><option value="Inclusive">Included</option></select>
                          </div>
                        </td>
                      )}
                      <td className="py-2.5 pr-2 text-right font-medium tabular-nums text-slate-900">{fmtNum(calc.rows[i].total)}</td>
                      <td className="py-2.5 text-right"><button type="button" onClick={() => dropLine(l.key)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${l.name}`}><Trash2 className="h-4 w-4" /></button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-5">
          <Card className="p-5 sm:p-6">
            <Field label="Note"><textarea className={inputCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </Card>

          {isNew ? (
            <Card className="p-5 sm:p-6">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">{kind.payLabel}{kind.id === 'sale' ? ' now (optional)' : ''}</h3>
                <button type="button" onClick={() => setPays((p) => p.map((x, i) => (i === 0 ? { ...x, amount: String(calc.grand) } : x)))} disabled={calc.grand <= 0}
                  className="text-sm font-medium text-brand-700 hover:text-brand-800 disabled:opacity-40">Pay in full</button>
              </div>
              <div className="space-y-2.5">
                {pays.map((p, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-[8rem_9rem_1fr_auto]">
                    <input type="number" min="0" step="any" className={inputCls} placeholder="Amount" value={p.amount} onChange={(e) => setPays((ps) => ps.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                    <select className={inputCls} value={p.payment_type} onChange={(e) => setPays((ps) => ps.map((x, j) => (j === i ? { ...x, payment_type: e.target.value } : x)))}>{payTypes.map((t) => <option key={t}>{t}</option>)}</select>
                    <input className={inputCls} placeholder="Note" value={p.note} onChange={(e) => setPays((ps) => ps.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                    {pays.length > 1 && <button type="button" onClick={() => setPays((ps) => ps.filter((_, j) => j !== i))} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove payment"><Trash2 className="h-4 w-4" /></button>}
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => setPays((p) => [...p, { amount: '', payment_type: payTypes[0] ?? '', note: '' }])} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"><Plus className="h-4 w-4" /> Add another</button>
              {paidNow > calc.grand && calc.grand >= 0 && <p className="mt-3 text-xs text-slate-500">The amount above the total ({fmtNum(paidNow - calc.grand)}) is treated as change and not recorded as a payment.</p>}
            </Card>
          ) : (
            <Alert tone="info">Payments are managed from the list: open the {kind.singular.toLowerCase()} there to add or remove them.</Alert>
          )}
        </div>

        <Card className="h-fit space-y-3 p-5 sm:p-6 lg:sticky lg:top-24">
          <h3 className="text-sm font-semibold text-slate-900">Summary</h3>
          <Row2 label="Subtotal" value={site.money(calc.subtotal)} />
          <div className="grid grid-cols-[1fr_5.5rem] items-center gap-2 text-sm">
            <span className="text-slate-600">Other charges</span>
            <input type="number" min="0" step="any" className={`${inputCls} !py-1.5 text-right`} value={ocInput} placeholder="0" onChange={(e) => setOcInput(e.target.value)} />
          </div>
          {showTax && toNum(ocInput) > 0 && (
            <select className={`${inputCls} !py-1.5`} value={ocTax} onChange={(e) => setOcTax(e.target.value)}><option value="">No tax on charges</option>{taxes.filter((t) => t.status !== 0).map((t) => <option key={t.id} value={t.id}>{t.tax_name} ({Number(t.tax)}%)</option>)}</select>
          )}
          <div className="grid grid-cols-[1fr_4.5rem_5.5rem] items-center gap-2 text-sm">
            <span className="text-slate-600">Discount</span>
            <select className={`${inputCls} !py-1.5`} value={discType} onChange={(e) => setDiscType(e.target.value as typeof discType)}><option value="in_percentage">%</option><option value="in_fixed">Fixed</option></select>
            <input type="number" min="0" step="any" className={`${inputCls} !py-1.5 text-right`} value={discInput} placeholder="0" onChange={(e) => setDiscInput(e.target.value)} />
          </div>
          {calc.discAmt > 0 && <Row2 label="Discount amount" value={`− ${site.money(calc.discAmt)}`} muted />}
          {calc.roundOff !== 0 && <Row2 label="Rounding" value={site.money(calc.roundOff)} muted />}
          <div className="flex items-baseline justify-between border-t border-slate-100 pt-3">
            <span className="text-sm font-semibold text-slate-900">Total</span>
            <span className="text-2xl font-semibold tabular-nums text-brand-800">{site.money(calc.grand)}</span>
          </div>
          {isNew && toNum(paidNow) > 0 && <Row2 label={kind.payLabel} value={site.money(Math.min(paidNow, calc.grand))} muted />}
          {isNew && owed > 0 && <Row2 label="Still to pay" value={site.money(owed)} highlight />}
          <p className="text-xs text-slate-400">Totals are checked again by the system when you save.</p>
        </Card>
      </div>

      <div className="no-print fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:left-64">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <p className="hidden text-sm text-slate-500 sm:block">{lines.length} item{lines.length === 1 ? '' : 's'} · Total <span className="font-semibold text-slate-900">{site.money(calc.grand)}</span></p>
          {smsOn && partyId !== 1 && status !== 'Quotation' && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={sendSms} onChange={(e) => setSendSms(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Send SMS to the customer</label>}
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="secondary" onClick={() => navigate(kind.listPath)}>Cancel</Button>
            <Button type="button" busy={busy} onClick={save}><Save className="h-4 w-4" /> Save {kind.singular.toLowerCase()}</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Row2({ label, value, muted, highlight }: { label: string; value: string; muted?: boolean; highlight?: boolean }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className={muted ? 'text-slate-500' : 'text-slate-600'}>{label}</span>
      <span className={`tabular-nums ${highlight ? 'font-semibold text-amber-700' : muted ? 'text-slate-600' : 'font-medium text-slate-900'}`}>{value}</span>
    </div>
  )
}
