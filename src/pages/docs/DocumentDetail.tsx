import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { todayLocal } from '../../lib/date'
import { Printer, ReceiptText, Tag, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { printPath } from './printLinks'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { fmtNum, toNum } from '../../lib/money'
import { usePaymentTypes } from '../../lib/usePaymentTypes'
import { useAuth } from '../../auth/useAuth'
import { useSite } from '../../site/siteContext'
import { useToast } from '../../components/toast'
import { Alert, Badge, Button, ConfirmDialog, Field, Modal, inputCls } from '../../components/ui'
import { Spinner } from '../../components/Brand'
import type { DocKind } from './docConfigs'
import { VIEW_ALL } from './docConfigs'

export function payTone(s: string | null) { return s === 'Paid' ? 'green' : s === 'Partial' ? 'amber' : 'red' } // eslint-disable-line react-refresh/only-export-components

/** One document in full: items, totals and its payments (add / remove). */
export default function DocumentDetail({ kind, id, onClose, onChanged }: { kind: DocKind; id: number; onClose: () => void; onChanged: () => void }) {
  const { can, profile } = useAuth()
  const site = useSite()
  const toast = useToast()
  const types = usePaymentTypes()
  const [h, setH] = useState<Row | null>(null)
  const [lines, setLines] = useState<Row[]>([])
  const [pays, setPays] = useState<Row[]>([])
  const [names, setNames] = useState<Record<number, string>>({})
  const [party, setParty] = useState('')
  const [linked, setLinked] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [type, setType] = useState('')
  const [payDate, setPayDate] = useState(todayLocal())
  const [payNote, setPayNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<Row | null>(null)

  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([
      supabase.from(kind.header).select('*').eq('id', id).maybeSingle(),
      supabase.from(kind.lines).select('*').eq(kind.fk, id).order('id'),
      supabase.from(kind.payments).select('*').eq(kind.fk, id).order('id'),
    ])
    if (a.error || !a.data) return setError(a.error?.message ?? 'Not found.')
    setH(a.data); setLines((b.data ?? []) as Row[]); setPays((c.data ?? []) as Row[])
    const ids = [...new Set((b.data ?? []).map((l) => l.item_id as number))]
    if (ids.length) {
      const { data } = await supabase.from('db_items').select('id, item_name').in('id', ids)
      setNames(Object.fromEntries((data ?? []).map((r) => [r.id, r.item_name])))
    }
    const p = await supabase.from(kind.party.table).select(kind.party.nameCol).eq('id', a.data[kind.party.idCol]).maybeSingle()
    setParty(String((p.data as unknown as Row | null)?.[kind.party.nameCol] ?? ''))
    if (kind.linked && a.data[kind.linked.idCol]) {
      const l = await supabase.from(kind.linked.table).select(kind.linked.codeCol).eq('id', a.data[kind.linked.idCol]).maybeSingle()
      setLinked(String((l.data as unknown as Row | null)?.[kind.linked.codeCol] ?? ''))
    }
  }, [kind, id])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!type && types.length) setType(types[0]) }, [types, type])

  const due = h ? Math.max(0, toNum(h.grand_total) - toNum(h.paid_amount)) : 0
  useEffect(() => { setAmount(due > 0 ? String(due) : '') }, [due])

  const mine = h ? (can(VIEW_ALL[kind.id]) || String(h.created_by ?? '').toUpperCase() === String(profile?.username ?? '#').toUpperCase()) : false
  const finalDoc = !kind.statusCol || h?.[kind.statusCol] === 'Final' || kind.id !== 'sale'

  async function addPayment(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (toNum(amount) <= 0) return setError('Enter an amount more than zero.')
    setBusy(true)
    const arg = kind.id === 'sale' ? 'p_sale' : kind.id === 'purchase' ? 'p_purchase' : 'p_return'
    const { error: err } = await supabase.rpc(kind.rpc.addPayment, { [arg]: id, p_amount: Number(amount), p_type: type, p_note: payNote, p_date: payDate })
    setBusy(false)
    if (err) return setError(err.message)
    toast(`${kind.payLabel} added`)
    setPayNote('')
    await load(); onChanged()
  }

  async function removePayment() {
    if (!removing) return
    setBusy(true)
    const { error: err } = await supabase.rpc(kind.rpc.removePayment, { p_id: removing.id })
    setBusy(false)
    if (err) { toast(err.message, 'error'); return }
    toast(`${kind.payLabel} removed`)
    setRemoving(null)
    await load(); onChanged()
  }

  return (
    <Modal
      title={h ? `${kind.singular} ${h[kind.codeCol] ?? ''}` : kind.singular} onClose={onClose} wide
      footer={h && (
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <a href={printPath(kind.id, id)} target="_blank" rel="noopener" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-[0_1px_2px_rgb(15_23_42/0.05)] hover:bg-slate-50"><Printer className="h-4 w-4" /> Print {kind.id === 'sale' ? 'invoice' : 'document'}</a>
            {kind.id === 'sale' && <a href={printPath(kind.id, id, true)} target="_blank" rel="noopener" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-[0_1px_2px_rgb(15_23_42/0.05)] hover:bg-slate-50"><ReceiptText className="h-4 w-4" /> Receipt (80 mm)</a>}
            {kind.id === 'purchase' && can('print_labels') && <Link to={`/items/labels?purchase=${id}`} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-[0_1px_2px_rgb(15_23_42/0.05)] hover:bg-slate-50"><Tag className="h-4 w-4" /> Print labels</Link>}
          </div>
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </div>
      )}
    >
      {!h ? (error ? <Alert>{error}</Alert> : <div className="flex justify-center py-10 text-brand-500"><Spinner className="h-6 w-6" /></div>) : (
        <div className="space-y-5">
          {error && <Alert>{error}</Alert>}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
            <Info label={kind.party.noun} value={party || '—'} />
            <Info label="Date" value={h[kind.dateCol] ?? '—'} />
            <Info label="Status" value={<span className="flex flex-wrap gap-1.5">{kind.statusCol && <Badge tone={h[kind.statusCol] === 'Final' || h[kind.statusCol] === 'Received' ? 'blue' : 'slate'}>{h[kind.statusCol]}</Badge>}<Badge tone={payTone(h.payment_status)}>{h.payment_status ?? 'Unpaid'}</Badge></span>} />
            <Info label="Created by" value={h.created_by ?? '—'} />
            {kind.linked && <Info label={kind.linked.label} value={linked || 'None'} />}
            {h.reference_no && <Info label="Reference" value={h.reference_no} />}
            {h[kind.noteCol] && <div className="col-span-2 sm:col-span-4"><Info label="Note" value={h[kind.noteCol]} /></div>}
          </dl>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 text-right font-medium">Qty</th><th className="px-3 py-2 text-right font-medium">{kind.priceLabel}</th><th className="px-3 py-2 text-right font-medium">Discount</th>{!site.taxDisabled && <th className="px-3 py-2 text-right font-medium">Tax</th>}<th className="px-3 py-2 text-right font-medium">Total</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2 font-medium text-slate-900">{names[l.item_id] ?? `#${l.item_id}`}{l.description && <span className="block text-xs font-normal text-slate-400">{l.description}</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{Number(l[kind.qtyCol])}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtNum(l.price_per_unit)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-500">{l.discount_amt ? fmtNum(l.discount_amt) : '—'}</td>
                    {!site.taxDisabled && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{l.tax_amt ? fmtNum(l.tax_amt) : '—'}</td>}
                    <td className="px-3 py-2 text-right font-medium tabular-nums">{fmtNum(l.total_cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="ml-auto max-w-xs space-y-1.5 text-sm">
            <T l="Subtotal" v={site.money(h.subtotal)} />
            {h.other_charges_amt ? <T l="Other charges" v={site.money(h.other_charges_amt)} /> : null}
            {h.tot_discount_to_all_amt ? <T l="Discount" v={`− ${site.money(h.tot_discount_to_all_amt)}`} /> : null}
            {h.round_off ? <T l="Rounding" v={site.money(h.round_off)} /> : null}
            <div className="flex items-baseline justify-between border-t border-slate-100 pt-2"><span className="font-semibold">Total</span><span className="text-lg font-semibold tabular-nums">{site.money(h.grand_total)}</span></div>
            <T l={kind.payLabel === 'Refund' ? 'Refunded' : 'Paid'} v={site.money(h.paid_amount ?? 0)} />
            <div className="flex justify-between"><span className="font-medium text-slate-700">Due</span><span className={`font-semibold tabular-nums ${due > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{site.money(due)}</span></div>
          </div>

          <div>
            <h4 className="mb-2 text-sm font-semibold text-slate-900">{kind.payLabel}s</h4>
            {pays.length === 0 ? <p className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-sm text-slate-500">None recorded.</p> : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[28rem] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 text-right font-medium">Amount</th><th className="px-3 py-2 font-medium">Note</th><th className="px-3 py-2 font-medium">By</th><th /></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {pays.map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2">{p.payment_date}</td><td className="px-3 py-2">{p.payment_type}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">{fmtNum(p.payment)}{toNum(p.change_return) > 0 && <span className="block text-xs font-normal text-slate-400">change {fmtNum(p.change_return)}</span>}</td>
                        <td className="px-3 py-2 text-slate-500">{p.payment_note || '—'}</td><td className="px-3 py-2 text-slate-500">{p.created_by}</td>
                        <td className="px-2 py-2 text-right">{can(kind.perms.payDelete) && mine && <button onClick={() => setRemoving(p)} className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove payment"><Trash2 className="h-4 w-4" /></button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {can(kind.perms.payAdd) && mine && due > 0 && finalDoc && (
              <form onSubmit={addPayment} className="mt-3 grid gap-2.5 rounded-xl bg-slate-50 p-3.5 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
                <Field label={`Add ${kind.payLabel.toLowerCase()}`}><input type="number" min="0" step="any" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
                <Field label="Type"><select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t}>{t}</option>)}</select></Field>
                <Field label="Date"><input type="date" className={inputCls} value={payDate} onChange={(e) => setPayDate(e.target.value)} /></Field>
                <Button type="submit" busy={busy}>Add</Button>
                <div className="sm:col-span-4"><input className={inputCls} placeholder="Note (optional)" value={payNote} onChange={(e) => setPayNote(e.target.value)} /></div>
              </form>
            )}
          </div>
        </div>
      )}
      {removing && <ConfirmDialog title={`Remove ${kind.payLabel.toLowerCase()}?`} message={<>Remove the {fmtNum(removing.payment)} {removing.payment_type} {kind.payLabel.toLowerCase()}? The balance will be recalculated.</>} confirmLabel="Remove" busy={busy} onConfirm={removePayment} onCancel={() => setRemoving(null)} />}
    </Modal>
  )
}

const Info = ({ label, value }: { label: string; value: React.ReactNode }) => (<div><dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</dt><dd className="mt-0.5 text-slate-900">{value}</dd></div>)
const T = ({ l, v }: { l: string; v: string }) => (<div className="flex justify-between"><span className="text-slate-500">{l}</span><span className="tabular-nums text-slate-700">{v}</span></div>)
