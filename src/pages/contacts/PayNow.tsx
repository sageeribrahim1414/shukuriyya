import { useEffect, useState, type FormEvent } from 'react'
import { todayLocal } from '../../lib/date'
import { Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { toNum } from '../../lib/money'
import { usePaymentTypes } from '../../lib/usePaymentTypes'
import { useAuth } from '../../auth/useAuth'
import { useSite } from '../../site/siteContext'
import { useToast } from '../../components/toast'
import { Alert, Button, Field, Modal, inputCls } from '../../components/ui'
import { Spinner } from '../../components/Brand'
import type { ContactKind } from './ContactPage'

const CFG = {
  Customer: { rpc: 'add_customer_payment', retRpc: 'add_customer_return_payment', obTable: 'db_cobpayments', obKind: 'customer', obCol: 'customer_id', docs: 'db_sales', docsStatusCol: 'sales_status', docsStatusVal: 'Final', rets: 'db_salesreturn', payKey: 'sales_payment_add', retKey: 'sales_return_payment_add', delKey: 'sales_payment_delete', invoiceWord: 'invoices' },
  Supplier: { rpc: 'add_supplier_payment', retRpc: 'add_supplier_return_payment', obTable: 'db_sobpayments', obKind: 'supplier', obCol: 'supplier_id', docs: 'db_purchase', docsStatusCol: 'purchase_status', docsStatusVal: 'Received', rets: 'db_purchasereturn', payKey: 'purchase_payment_add', retKey: 'purchase_return_payment_add', delKey: 'purchase_payment_delete', invoiceWord: 'purchases' },
} as const

/** Pay everything a customer owes (or a supplier is owed): opening balance first, then the oldest unpaid invoices. */
export default function PayNow({ kind, contact, onClose, onChanged }: { kind: ContactKind; contact: Row; onClose: () => void; onChanged: () => void }) {
  const c = CFG[kind.noun]
  const { can } = useAuth()
  const site = useSite()
  const toast = useToast()
  const types = usePaymentTypes()
  const [loading, setLoading] = useState(true)
  const [obDue, setObDue] = useState(0)
  const [docsDue, setDocsDue] = useState(0)
  const [retDue, setRetDue] = useState(0)
  const [obPays, setObPays] = useState<Row[]>([])
  const [mode, setMode] = useState<'pay' | 'refund'>('pay')
  const [amount, setAmount] = useState('')
  const [type, setType] = useState('')
  const [date, setDate] = useState(todayLocal())
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    const [ob, docs, rets] = await Promise.all([
      supabase.from(c.obTable).select('*').eq(c.obCol, contact.id).order('id'),
      supabase.from(c.docs).select('grand_total, paid_amount').eq(c.obCol, contact.id).eq(c.docsStatusCol, c.docsStatusVal).limit(5000),
      supabase.from(c.rets).select('grand_total, paid_amount').eq(c.obCol, contact.id).limit(5000),
    ])
    const paidOb = (ob.data ?? []).reduce((a, r) => a + toNum(r.payment), 0)
    setObPays((ob.data ?? []) as Row[])
    setObDue(Math.max(0, toNum(contact.opening_balance) - paidOb))
    setDocsDue((docs.data ?? []).reduce((a, r) => a + Math.max(0, toNum(r.grand_total) - toNum(r.paid_amount)), 0))
    setRetDue((rets.data ?? []).reduce((a, r) => a + Math.max(0, toNum(r.grand_total) - toNum(r.paid_amount)), 0))
    setLoading(false)
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!type && types.length) setType(types[0]) }, [types, type])

  const owed = obDue + docsDue
  useEffect(() => { setAmount(String(mode === 'pay' ? owed : retDue)) }, [mode, owed, retDue])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (toNum(amount) <= 0) return setError('Enter an amount more than zero.')
    setBusy(true)
    const arg = kind.noun === 'Customer' ? 'p_customer' : 'p_supplier'
    const { error: err } = await supabase.rpc(mode === 'pay' ? c.rpc : c.retRpc, { [arg]: contact.id, p_amount: Number(amount), p_type: type, p_note: note, p_date: date })
    setBusy(false)
    if (err) return setError(err.message)
    toast(mode === 'pay' ? 'Payment recorded' : 'Refund recorded')
    setNote('')
    await load(); onChanged()
  }

  async function dropOb(p: Row) {
    if (!window.confirm(`Remove the opening-balance payment of ${p.payment}?`)) return
    const { error: err } = await supabase.rpc('delete_opening_balance_payment', { p_kind: c.obKind, p_id: p.id })
    if (err) return toast(err.message, 'error')
    toast('Payment removed')
    await load(); onChanged()
  }

  const customer = kind.noun === 'Customer'
  return (
    <Modal title={`${customer ? 'Receive payment from' : 'Pay'} ${contact[kind.nameCol]}`} onClose={onClose}>
      {loading ? <div className="flex justify-center py-8 text-brand-500"><Spinner className="h-6 w-6" /></div> : (
        <div className="space-y-4">
          {error && <Alert>{error}</Alert>}
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Opening balance due" value={site.money(obDue)} />
            <Stat label={`Unpaid ${c.invoiceWord}`} value={site.money(docsDue)} />
            <Stat label="Total owed" value={site.money(owed)} strong />
          </div>
          {retDue > 0 && can(c.retKey) && can(c.payKey) && (
            <div className="flex rounded-xl bg-slate-100 p-1 text-sm font-medium">
              <button onClick={() => setMode('pay')} className={`flex-1 rounded-lg py-1.5 ${mode === 'pay' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>{customer ? 'Customer pays' : 'We pay supplier'}</button>
              <button onClick={() => setMode('refund')} className={`flex-1 rounded-lg py-1.5 ${mode === 'refund' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>{customer ? 'Refund to customer' : 'Supplier pays us'} ({site.money(retDue)})</button>
            </div>
          )}
          {(mode === 'pay' ? owed : retDue) <= 0 ? <Alert tone="success">Nothing is owed right now.</Alert> : (
            <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
              <Field label="Amount"><input type="number" min="0" step="any" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
              <Field label="Type"><select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t}>{t}</option>)}</select></Field>
              <Field label="Date"><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
              <Field label="Note"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <div className="sm:col-span-2"><Button type="submit" busy={busy} className="w-full">{mode === 'pay' ? 'Record payment' : 'Record refund'}</Button></div>
              {mode === 'pay' && <p className="text-xs text-slate-500 sm:col-span-2">The opening balance is cleared first, then the oldest unpaid {c.invoiceWord}.</p>}
            </form>
          )}
          {obPays.length > 0 && (
            <div>
              <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Opening-balance payments</h4>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
                {obPays.map((p) => (
                  <li key={p.id} className="flex items-center justify-between px-3 py-2"><span>{p.payment_date} · {p.payment_type}</span><span className="flex items-center gap-2 tabular-nums font-medium">{site.money(p.payment)}{can(c.delKey) && <button onClick={() => dropOb(p)} className="rounded p-1 text-slate-400 hover:text-red-600" aria-label="Remove"><Trash2 className="h-3.5 w-3.5" /></button>}</span></li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

const Stat = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className={`rounded-xl px-2 py-2.5 ${strong ? 'bg-amber-50' : 'bg-slate-50'}`}><p className="text-[0.68rem] font-medium uppercase tracking-wide text-slate-400">{label}</p><p className={`mt-0.5 text-sm font-semibold tabular-nums ${strong ? 'text-amber-800' : 'text-slate-800'}`}>{value}</p></div>
)
