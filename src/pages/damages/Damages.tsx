import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { todayLocal } from '../../lib/date'
import { useResource, type Row } from '../../lib/useResource'
import { toNum } from '../../lib/money'
import { useAuth } from '../../auth/useAuth'
import { useSite } from '../../site/siteContext'
import { useToast } from '../../components/toast'
import { DataTable, type Column } from '../../components/DataTable'
import { AsyncPicker, type PickerOption } from '../../components/AsyncPicker'
import { Alert, Badge, Button, ConfirmDialog, Field, Modal, PageHeader, inputCls } from '../../components/ui'

/** Why goods were lost. The list is only a convenience: the database accepts any short text. */
const REASONS = ['Broken', 'Spoiled', 'Weather / water damage', 'Expired', 'Theft / missing', 'Handling accident', 'Other']
const reasonTone = (r: string) => (r === 'Theft / missing' ? 'red' : r === 'Expired' || r === 'Spoiled' ? 'amber' : 'slate') as 'red' | 'amber' | 'slate'

interface Form { id: number | null; item_id: number | null; item_label: string; stock: number; unit_cost: number | null; keep_qty: number; damage_date: string; qty: string; reason: string; note: string }
const blank = (): Form => ({ id: null, item_id: null, item_label: '', stock: 0, unit_cost: null, keep_qty: 0, damage_date: todayLocal(), qty: '', reason: '', note: '' })
const num = (v: unknown) => Number(v) || 0
const qty = (v: unknown) => num(v).toLocaleString(undefined, { maximumFractionDigits: 2 })

export default function Damages() {
  const { can } = useAuth()
  const site = useSite()
  const toast = useToast()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [reasonFilter, setReasonFilter] = useState('')
  const [itemFilter, setItemFilter] = useState<{ id: number; label: string } | null>(null)
  const res = useResource({
    table: 'db_damages', select: '*, db_items(item_name, item_code)', searchCols: ['damage_code', 'reason', 'note', 'created_by'], order: { col: 'damage_date', asc: false },
    filters: { ...(reasonFilter ? { reason: reasonFilter } : {}), ...(itemFilter ? { item_id: itemFilter.id } : {}) },
    apply: (q) => { let r = q; if (from) r = r.gte('damage_date', from); if (to) r = r.lte('damage_date', to); return r }, applyKey: `${from}|${to}`,
  })
  const [params, setParams] = useSearchParams()
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [sum, setSum] = useState<{ loss: number; qty: number; entries: number } | null>(null)

  // exact totals for the chosen period / reason / item (not just the rows on this page)
  useEffect(() => {
    let alive = true
    supabase.rpc('damages_summary', { p_from: from || null, p_to: to || null, p_reason: reasonFilter || null, p_item: itemFilter?.id ?? null })
      .then(({ data }) => { if (alive && data) setSum(data as { loss: number; qty: number; entries: number }) })
    return () => { alive = false }
  }, [from, to, reasonFilter, itemFilter, res.rows])

  useEffect(() => {
    if (params.get('new') && can('damages_add')) { setError(null); setForm(blank()); params.delete('new'); setParams(params, { replace: true }) }
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  const searchItems = async (term: string): Promise<PickerOption[]> => {
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    let query = supabase.from('db_items').select('id, item_name, item_code, custom_barcode, stock, purchase_price').order('item_name').limit(20)
    if (t) query = query.or(`item_name.ilike.%${t}%,item_code.ilike.%${t}%,custom_barcode.ilike.%${t}%`)
    const { data } = await query
    return ((data ?? []) as Row[]).map((r) => ({ id: r.id, label: r.item_name, sub: `${r.custom_barcode || r.item_code} · ${qty(r.stock)} in stock`, data: r }))
  }

  function pickItem(o: PickerOption | null) {
    const r = o?.data as Row | undefined
    setForm((f) => {
      if (!f) return f
      if (!r) return { ...f, item_id: null, item_label: '', stock: 0, unit_cost: null, keep_qty: 0 }
      const same = f.id != null && f.keep_qty > 0 && r.id === f.item_id   // editing and the same item chosen again: keep its stored cost
      return { ...f, item_id: r.id, item_label: r.item_name, stock: num(r.stock), unit_cost: same ? f.unit_cost : num(r.purchase_price), keep_qty: same ? f.keep_qty : 0 }
    })
  }

  function openEdit(r: Row) {
    setError(null)
    setForm({ id: r.id, item_id: r.item_id, item_label: r.db_items?.item_name ?? '', stock: 0, unit_cost: num(r.unit_cost), keep_qty: num(r.qty), damage_date: r.damage_date ?? todayLocal(), qty: String(num(r.qty)), reason: r.reason ?? '', note: r.note ?? '' })
    // the current stock figure, so the form can warn before the database has to refuse
    supabase.from('db_items').select('stock').eq('id', r.item_id).maybeSingle().then(({ data }) => setForm((f) => (f && f.id === r.id ? { ...f, stock: num(data?.stock) } : f)))
  }

  const available = form ? form.stock + form.keep_qty : 0
  const loss = form && form.unit_cost != null ? Math.round(toNum(form.qty) * form.unit_cost * 100) / 100 : null

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setError(null)
    if (!form.item_id) return setError('Choose the item that was damaged.')
    if (toNum(form.qty) <= 0) return setError('Enter a quantity more than zero.')
    if (toNum(form.qty) > available) return setError(`Only ${qty(available)} of this item is in stock, so ${qty(form.qty)} cannot be recorded as damaged.`)
    if (!form.reason) return setError('Choose a reason.')
    setBusy(true)
    const { error: err } = await supabase.rpc('save_damage', { p: { id: form.id, item_id: form.item_id, qty: toNum(form.qty), damage_date: form.damage_date, reason: form.reason, note: form.note.trim() || null } })
    setBusy(false)
    if (err) return setError(err.message)
    toast(form.id == null ? 'Damage recorded' : 'Damage saved')
    setForm(null); res.reload()
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error: err } = await supabase.rpc('delete_damage', { p_id: deleting.id })
    setBusy(false)
    if (err) return toast(err.message, 'error')
    toast('Damage deleted. The quantity is back in stock.'); setDeleting(null); res.reload()
  }

  const columns: Column[] = [
    { header: 'Code', sortKey: 'damage_code', render: (r) => <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">{r.damage_code ?? '—'}</span> },
    { header: 'Date', sortKey: 'damage_date', render: (r) => <span className="whitespace-nowrap">{r.damage_date ?? '—'}</span> },
    { header: 'Item', render: (r) => <div><p className="font-medium text-slate-900">{r.db_items?.item_name ?? '—'}</p><p className="text-xs text-slate-400">{r.db_items?.item_code}{r.note ? ` · ${r.note}` : ''}</p></div> },
    { header: 'Reason', render: (r) => <Badge tone={reasonTone(r.reason)}>{r.reason}</Badge> },
    { header: 'Qty', sortKey: 'qty', align: 'right', render: (r) => <span className="tabular-nums">{qty(r.qty)}</span> },
    { header: 'Cost each', align: 'right', render: (r) => <span className="tabular-nums text-slate-500">{site.money(r.unit_cost)}</span> },
    { header: 'Loss', sortKey: 'loss_amount', align: 'right', render: (r) => <span className="tabular-nums font-semibold text-red-600">{site.money(r.loss_amount)}</span> },
    { header: 'By', render: (r) => <span className="text-slate-500">{r.created_by ?? '—'}</span> },
    {
      header: 'Actions', align: 'right', render: (r) => (
        <div className="flex justify-end gap-1">
          {can('damages_edit') && <button onClick={() => openEdit(r)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><Pencil className="h-4 w-4" /> Edit</button>}
          {can('damages_delete') && <button onClick={() => setDeleting(r)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Delete damage"><Trash2 className="h-4 w-4" /></button>}
        </div>
      ),
    },
  ]

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Damages" subtitle="Goods that were broken, spoiled or lost. Each entry comes off your stock and counts as a loss at the item's purchase price." actions={can('damages_add') && <Button onClick={() => { setError(null); setForm(blank()) }}><Plus className="h-4 w-4" /> Log damage</Button>} />

      {sum && (
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-[var(--radius-card)] border-t-[3px] border-red-400 bg-white p-4 shadow-card"><p className="text-sm text-slate-500">Total loss</p><p className="mt-0.5 text-2xl font-bold tracking-tight text-red-600">{site.money(sum.loss)}</p></div>
          <div className="rounded-[var(--radius-card)] border-t-[3px] border-amber-400 bg-white p-4 shadow-card"><p className="text-sm text-slate-500">Units damaged</p><p className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">{qty(sum.qty)}</p></div>
          <div className="rounded-[var(--radius-card)] border-t-[3px] border-slate-300 bg-white p-4 shadow-card"><p className="text-sm text-slate-500">Entries</p><p className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">{Number(sum.entries).toLocaleString()}</p></div>
        </div>
      )}

      <DataTable
        res={res} columns={columns} minWidth="56rem" searchPlaceholder="Search damages…" empty="No damages recorded."
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-56"><AsyncPicker value={itemFilter?.id ?? null} valueLabel={itemFilter?.label} clearable placeholder="All items" onPick={(o) => { setItemFilter(o ? { id: o.id, label: o.label } : null); res.setPage(0) }} search={searchItems} /></div>
            <select className={`${inputCls} !w-auto`} value={reasonFilter} onChange={(e) => { setReasonFilter(e.target.value); res.setPage(0) }} aria-label="Reason"><option value="">All reasons</option>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
            <input type="date" className={`${inputCls} !w-auto`} value={from} onChange={(e) => { setFrom(e.target.value); res.setPage(0) }} aria-label="From date" />
            <input type="date" className={`${inputCls} !w-auto`} value={to} onChange={(e) => { setTo(e.target.value); res.setPage(0) }} aria-label="To date" />
          </div>
        }
      />

      {form && (
        <Modal title={form.id == null ? 'Log a damage' : 'Edit damage'} onClose={() => setForm(null)}
          footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button busy={busy} onClick={(e) => save(e as unknown as FormEvent)}>Save</Button></>}>
          <form onSubmit={save} className="space-y-4">
            {error && <Alert>{error}</Alert>}
            <Field label="Item" required>
              <AsyncPicker value={form.item_id} valueLabel={form.item_label} onPick={pickItem} search={searchItems} placeholder="Search by name, code or barcode…" autoFocus={form.id == null} />
            </Field>
            {form.item_id && (
              <p className="-mt-1 rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-slate-600">
                In stock: <b className="text-slate-900">{qty(available)}</b>{form.keep_qty > 0 && <span className="text-slate-400"> (counting this entry)</span>}
                {form.unit_cost != null && <> · Cost each: <b className="text-slate-900">{site.money(form.unit_cost)}</b></>}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Quantity damaged" required><input type="number" min="0" step="any" max={available || undefined} className={inputCls} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} /></Field>
              <Field label="Date" required><input type="date" max={todayLocal()} className={inputCls} value={form.damage_date} onChange={(e) => setForm({ ...form, damage_date: e.target.value })} /></Field>
            </div>
            <Field label="Reason" required>
              <select className={inputCls} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}>
                <option value="">Choose…</option>
                {REASONS.map((r) => <option key={r}>{r}</option>)}
                {form.reason && !REASONS.includes(form.reason) && <option>{form.reason}</option>}
              </select>
            </Field>
            <Field label="Note" hint="What happened, where, who was involved (optional)."><textarea className={inputCls} rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
            <div className="flex items-center justify-between rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm">
              <span className="text-red-800">Loss recorded</span>
              <b className="text-lg tabular-nums text-red-700">{loss != null && toNum(form.qty) > 0 ? site.money(loss) : '—'}</b>
            </div>
            <button type="submit" className="hidden" />
          </form>
        </Modal>
      )}
      {deleting && <ConfirmDialog title="Delete this damage?" message={<>Delete <b>{deleting.damage_code}</b> ({qty(deleting.qty)} × {deleting.db_items?.item_name})? The quantity goes back into stock and the {site.money(deleting.loss_amount)} loss is removed from your profit figures.</>} busy={busy} onConfirm={remove} onCancel={() => setDeleting(null)} />}
    </div>
  )
}
