import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { todayLocal } from '../../lib/date'
import { useSearchParams } from 'react-router-dom'
import { Pencil, Plus, Trash2, Wallet } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useResource, type Row } from '../../lib/useResource'
import { useAuth } from '../../auth/useAuth'
import { useToast } from '../../components/toast'
import { DataTable, StatusSwitch, type Column } from '../../components/DataTable'
import { Alert, Badge, Button, ConfirmDialog, Field, Modal, PageHeader, inputCls } from '../../components/ui'
import PayNow from './PayNow'

export interface ContactKind {
  noun: 'Customer' | 'Supplier'
  plural: string
  table: 'db_customers' | 'db_suppliers'
  nameCol: 'customer_name' | 'supplier_name'
  codeCol: 'customer_code' | 'supplier_code'
  dueCol: 'sales_due' | 'purchase_due'
  perms: { add: string; edit: string; delete: string }
  /** Customer 1 is the permanent walk-in customer. */
  protectedId?: number
  /** Customers store country/state ids as text, suppliers as numbers. */
  idsAreText: boolean
  blurb: string
}

const money = (v: unknown) => (v == null || v === '' ? '—' : Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))

interface Form {
  id: number | null; name: string; mobile: string; phone: string; email: string; tax_number: string
  country_id: string; state_id: string; city: string; postcode: string; address: string; opening_balance: string
}
const blank: Form = { id: null, name: '', mobile: '', phone: '', email: '', tax_number: '', country_id: '', state_id: '', city: '', postcode: '', address: '', opening_balance: '' }

export default function ContactPage({ kind }: { kind: ContactKind }) {
  const { can, profile } = useAuth()
  const toast = useToast()
  const res = useResource({ table: kind.table, searchCols: [kind.nameCol, kind.codeCol, 'mobile', 'email', 'city'], order: { col: 'id', asc: false } })
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [paying, setPaying] = useState<Row | null>(null)
  const [params, setParams] = useSearchParams()
  const [countries, setCountries] = useState<Row[]>([])
  const [states, setStates] = useState<Row[]>([])

  useEffect(() => {
    supabase.from('db_country').select('id, country').order('country').limit(500).then(({ data }) => setCountries((data ?? []) as Row[]))
    supabase.from('db_states').select('id, state, country').order('state').limit(1000).then(({ data }) => setStates((data ?? []) as Row[]))
  }, [])

  useEffect(() => {
    if (params.get('new') && can(kind.perms.add)) {
      setError(null)
      setForm({ ...blank })
      params.delete('new')
      setParams(params, { replace: true })
    }
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  const countryName = useMemo(() => countries.find((c) => String(c.id) === form?.country_id)?.country, [countries, form?.country_id])
  const stateOptions = useMemo(() => (countryName ? states.filter((s) => s.country === countryName) : states), [states, countryName])

  function openEdit(r: Row) {
    setError(null)
    setForm({
      id: r.id, name: r[kind.nameCol] ?? '', mobile: r.mobile ?? '', phone: r.phone ?? '', email: r.email ?? '', tax_number: r.tax_number ?? '',
      country_id: r.country_id != null ? String(r.country_id) : '', state_id: r.state_id != null ? String(r.state_id) : '',
      city: r.city ?? '', postcode: r.postcode ?? '', address: r.address ?? '', opening_balance: r.opening_balance != null ? String(r.opening_balance) : '',
    })
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setError(null)
    if (!form.name.trim()) return setError(`Enter the ${kind.noun.toLowerCase()}'s name.`)
    if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) return setError('That email address does not look right.')
    const ob = form.opening_balance.trim() === '' ? 0 : Number(form.opening_balance)
    if (Number.isNaN(ob)) return setError('Opening balance must be a number.')
    const idVal = (v: string) => (v === '' ? null : kind.idsAreText ? v : Number(v))
    const s = (v: string) => v.trim() || null
    const row: Row = {
      [kind.nameCol]: form.name.trim(), mobile: s(form.mobile), phone: s(form.phone), email: s(form.email), tax_number: s(form.tax_number),
      country_id: idVal(form.country_id), state_id: idVal(form.state_id), city: s(form.city), postcode: s(form.postcode), address: s(form.address),
      opening_balance: ob,
    }
    setBusy(true)
    const out = form.id == null
      ? await supabase.from(kind.table).insert({ ...row, status: 1, created_date: todayLocal(), created_by: profile?.username ?? null })
      : await supabase.from(kind.table).update(row).eq('id', form.id)
    setBusy(false)
    if (out.error) return setError(out.error.message)
    toast(form.id == null ? `${kind.noun} added` : `${kind.noun} saved`)
    setForm(null)
    res.reload()
  }

  async function setStatus(r: Row, on: boolean) {
    const { error: err } = await supabase.from(kind.table).update({ status: on ? 1 : 0 }).eq('id', r.id)
    if (err) return toast(err.message, 'error')
    res.reload()
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error: err, count } = await supabase.from(kind.table).delete({ count: 'exact' }).eq('id', deleting.id)
    setBusy(false)
    if (err) return toast(err.message, 'error')
    if (!count) return toast(`That ${kind.noun.toLowerCase()} couldn't be deleted.`, 'error')
    toast(`${kind.noun} deleted`)
    setDeleting(null)
    res.reload()
  }

  const editable = (r: Row) => can(kind.perms.edit) && r.id !== kind.protectedId
  const columns: Column[] = [
    { header: 'Code', sortKey: kind.codeCol, render: (r) => <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">{r[kind.codeCol] ?? '—'}</span> },
    {
      header: kind.noun, sortKey: kind.nameCol, render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r[kind.nameCol]} {r.id === kind.protectedId && <Badge tone="slate">Default</Badge>}</p>
          <p className="text-xs text-slate-500">{[r.mobile, r.email].filter(Boolean).join(' · ') || '—'}</p>
        </div>
      ),
    },
    { header: 'Opening balance', sortKey: 'opening_balance', align: 'right', render: (r) => <span className="tabular-nums">{money(r.opening_balance)}</span> },
    { header: kind.noun === 'Customer' ? 'Sales due' : 'Purchase due', sortKey: kind.dueCol, align: 'right', render: (r) => <span className={`tabular-nums ${Number(r[kind.dueCol]) > 0 ? 'font-medium text-amber-700' : ''}`}>{money(r[kind.dueCol])}</span> },
    {
      header: 'Status', sortKey: 'status', render: (r) => (
        <div className="flex items-center gap-2">
          <StatusSwitch on={r.status !== 0} disabled={!editable(r)} label={`Toggle ${kind.noun.toLowerCase()} status`} onChange={(v) => setStatus(r, v)} />
          <span className="text-xs text-slate-500">{r.status !== 0 ? 'Active' : 'Inactive'}</span>
        </div>
      ),
    },
    {
      header: 'Actions', align: 'right', render: (r) => (
        <div className="flex justify-end gap-1">
          {can(kind.noun === 'Customer' ? 'sales_payment_add' : 'purchase_payment_add') && <button onClick={() => setPaying(r)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-emerald-700 hover:bg-emerald-50" title={kind.noun === 'Customer' ? 'Receive a payment' : 'Make a payment'}><Wallet className="h-4 w-4" /> Pay</button>}
          {editable(r) && <button onClick={() => openEdit(r)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><Pencil className="h-4 w-4" /> Edit</button>}
          {can(kind.perms.delete) && r.id !== kind.protectedId && <button onClick={() => setDeleting(r)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${kind.noun.toLowerCase()}`}><Trash2 className="h-4 w-4" /></button>}
        </div>
      ),
    },
  ]

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => (f ? { ...f, [k]: e.target.value } : f))

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={kind.plural} subtitle={kind.blurb} actions={can(kind.perms.add) && <Button onClick={() => { setError(null); setForm({ ...blank }) }}><Plus className="h-4 w-4" /> New {kind.noun.toLowerCase()}</Button>} />
      <DataTable res={res} columns={columns} searchPlaceholder={`Search ${kind.plural.toLowerCase()} by name, phone, email…`} empty={`No ${kind.plural.toLowerCase()} yet.`} minWidth="46rem" />

      {form && (
        <Modal wide title={form.id == null ? `New ${kind.noun.toLowerCase()}` : `Edit ${kind.noun.toLowerCase()}`} onClose={() => setForm(null)}
          footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button busy={busy} onClick={(e) => save(e as unknown as FormEvent)}>Save</Button></>}>
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
            <div className="sm:col-span-2"><Field label={`${kind.noun} name`} required><input className={inputCls} value={form.name} maxLength={50} autoFocus onChange={set('name')} /></Field></div>
            <Field label="Mobile"><input className={inputCls} value={form.mobile} maxLength={15} onChange={set('mobile')} /></Field>
            <Field label="Phone"><input className={inputCls} value={form.phone} maxLength={15} onChange={set('phone')} /></Field>
            <Field label="Email"><input type="email" className={inputCls} value={form.email} maxLength={50} onChange={set('email')} /></Field>
            <Field label="Tax number"><input className={inputCls} value={form.tax_number} maxLength={50} onChange={set('tax_number')} /></Field>
            <Field label="Country">
              <select className={inputCls} value={form.country_id} onChange={(e) => setForm({ ...form, country_id: e.target.value, state_id: '' })}>
                <option value="">Choose…</option>
                {countries.map((c) => <option key={c.id} value={c.id}>{c.country}</option>)}
              </select>
            </Field>
            <Field label="State">
              <select className={inputCls} value={form.state_id} onChange={set('state_id')}>
                <option value="">Choose…</option>
                {stateOptions.map((s) => <option key={s.id} value={s.id}>{s.state}</option>)}
              </select>
            </Field>
            <Field label="City"><input className={inputCls} value={form.city} maxLength={50} onChange={set('city')} /></Field>
            <Field label="Postcode"><input className={inputCls} value={form.postcode} maxLength={10} onChange={set('postcode')} /></Field>
            <div className="sm:col-span-2"><Field label="Address"><textarea className={inputCls} rows={2} value={form.address} maxLength={250} onChange={set('address')} /></Field></div>
            <Field label="Opening balance" hint={kind.noun === 'Customer' ? 'Amount the customer already owed you before you started using this system.' : 'Amount you already owed the supplier before you started using this system.'}>
              <input type="number" step="any" className={inputCls} value={form.opening_balance} onChange={set('opening_balance')} />
            </Field>
            <button type="submit" className="hidden" />
          </form>
        </Modal>
      )}

      {paying && <PayNow kind={kind} contact={paying} onClose={() => setPaying(null)} onChanged={res.reload} />}
      {deleting && (
        <ConfirmDialog title={`Delete ${kind.noun.toLowerCase()}?`} message={<>Delete <b>{deleting[kind.nameCol]}</b>? A {kind.noun.toLowerCase()} with invoices can't be deleted: set them to Inactive instead.</>} busy={busy} onConfirm={remove} onCancel={() => setDeleting(null)} />
      )}
    </div>
  )
}
