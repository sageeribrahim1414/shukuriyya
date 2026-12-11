import { useEffect, useState, type FormEvent } from 'react'
import { todayLocal } from '../../lib/date'
import { useSearchParams } from 'react-router-dom'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useResource, type Row } from '../../lib/useResource'
import { toNum } from '../../lib/money'
import { useAuth } from '../../auth/useAuth'
import { useSite } from '../../site/siteContext'
import { useToast } from '../../components/toast'
import { DataTable, type Column } from '../../components/DataTable'
import { Alert, Badge, Button, ConfirmDialog, Field, Modal, PageHeader, inputCls } from '../../components/ui'

interface Form { id: number | null; category_id: string; expense_date: string; expense_amt: string; reference_no: string; expense_for: string; note: string }
const today = () => todayLocal()
const blank = (): Form => ({ id: null, category_id: '', expense_date: today(), expense_amt: '', reference_no: '', expense_for: '', note: '' })

export default function Expenses() {
  const { can } = useAuth()
  const site = useSite()
  const toast = useToast()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const res = useResource({
    table: 'db_expense', searchCols: ['expense_code', 'expense_for', 'reference_no', 'note', 'created_by'], order: { col: 'expense_date', asc: false },
    filters: catFilter ? { category_id: Number(catFilter) } : undefined,
    apply: (q) => { let r = q; if (from) r = r.gte('expense_date', from); if (to) r = r.lte('expense_date', to); return r }, applyKey: `${from}|${to}`,
  })
  const [params, setParams] = useSearchParams()
  const [cats, setCats] = useState<Row[]>([])
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [total, setTotal] = useState<number | null>(null)

  useEffect(() => { supabase.from('db_expense_category').select('id, category_name, status').order('category_name').limit(500).then(({ data }) => setCats((data ?? []) as Row[])) }, [])
  // total of everything matching the date range and category (not just this page)
  useEffect(() => {
    let q = supabase.from('db_expense').select('expense_amt').limit(5000)
    if (from) q = q.gte('expense_date', from)
    if (to) q = q.lte('expense_date', to)
    if (catFilter) q = q.eq('category_id', Number(catFilter))
    q.then(({ data }) => setTotal((data ?? []).reduce((a, r) => a + toNum(r.expense_amt), 0)))
  }, [from, to, catFilter, res.rows])

  useEffect(() => {
    if (params.get('new') && can('expense_add')) { setError(null); setForm(blank()); params.delete('new'); setParams(params, { replace: true }) }
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  const catName = (id: unknown) => cats.find((c) => c.id === id)?.category_name ?? '—'

  function openEdit(r: Row) {
    setError(null)
    setForm({ id: r.id, category_id: r.category_id != null ? String(r.category_id) : '', expense_date: r.expense_date ?? today(), expense_amt: String(r.expense_amt ?? ''), reference_no: r.reference_no ?? '', expense_for: r.expense_for ?? '', note: r.note ?? '' })
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setError(null)
    if (!form.category_id) return setError('Choose a category.')
    if (toNum(form.expense_amt) <= 0) return setError('Enter an amount more than zero.')
    const row = { category_id: Number(form.category_id), expense_date: form.expense_date, expense_amt: toNum(form.expense_amt), reference_no: form.reference_no.trim() || null, expense_for: form.expense_for.trim() || null, note: form.note.trim() || null }
    setBusy(true)
    const out = form.id == null ? await supabase.from('db_expense').insert(row) : await supabase.from('db_expense').update(row).eq('id', form.id)
    setBusy(false)
    if (out.error) return setError(out.error.message)
    toast(form.id == null ? 'Expense added' : 'Expense saved')
    setForm(null); res.reload()
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error: err, count } = await supabase.from('db_expense').delete({ count: 'exact' }).eq('id', deleting.id)
    setBusy(false)
    if (err) return toast(err.message, 'error')
    if (!count) return toast("That expense couldn't be deleted.", 'error')
    toast('Expense deleted'); setDeleting(null); res.reload()
  }

  const columns: Column[] = [
    { header: 'Code', sortKey: 'expense_code', render: (r) => <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">{r.expense_code ?? '—'}</span> },
    { header: 'Date', sortKey: 'expense_date', render: (r) => <span className="whitespace-nowrap">{r.expense_date ?? '—'}</span> },
    { header: 'Category', render: (r) => <Badge tone="blue">{catName(r.category_id)}</Badge> },
    { header: 'Spent on', render: (r) => <div><p className="font-medium text-slate-900">{r.expense_for || '—'}</p>{r.note && <p className="max-w-xs truncate text-xs text-slate-400">{r.note}</p>}</div> },
    { header: 'Reference', render: (r) => <span className="text-slate-500">{r.reference_no || '—'}</span> },
    { header: 'Amount', sortKey: 'expense_amt', align: 'right', render: (r) => <span className="tabular-nums font-medium text-slate-900">{site.money(r.expense_amt)}</span> },
    { header: 'By', render: (r) => <span className="text-slate-500">{r.created_by ?? '—'}</span> },
    {
      header: 'Actions', align: 'right', render: (r) => (
        <div className="flex justify-end gap-1">
          {can('expense_edit') && <button onClick={() => openEdit(r)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><Pencil className="h-4 w-4" /> Edit</button>}
          {can('expense_delete') && <button onClick={() => setDeleting(r)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Delete expense"><Trash2 className="h-4 w-4" /></button>}
        </div>
      ),
    },
  ]

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Expenses" subtitle="Money spent running the business." actions={can('expense_add') && <Button onClick={() => { setError(null); setForm(blank()) }}><Plus className="h-4 w-4" /> New expense</Button>} />
      <DataTable
        res={res} columns={columns} minWidth="52rem" searchPlaceholder="Search expenses…" empty="No expenses yet."
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${inputCls} !w-auto`} value={catFilter} onChange={(e) => { setCatFilter(e.target.value); res.setPage(0) }} aria-label="Category"><option value="">All categories</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.category_name}</option>)}</select>
            <input type="date" className={`${inputCls} !w-auto`} value={from} onChange={(e) => { setFrom(e.target.value); res.setPage(0) }} aria-label="From date" />
            <input type="date" className={`${inputCls} !w-auto`} value={to} onChange={(e) => { setTo(e.target.value); res.setPage(0) }} aria-label="To date" />
            {total != null && <span className="rounded-full bg-slate-100 px-3 py-1.5 text-sm text-slate-600">Total <b className="tabular-nums text-slate-900">{site.money(total)}</b></span>}
          </div>
        }
      />

      {form && (
        <Modal title={form.id == null ? 'New expense' : 'Edit expense'} onClose={() => setForm(null)}
          footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button busy={busy} onClick={(e) => save(e as unknown as FormEvent)}>Save</Button></>}>
          <form onSubmit={save} className="space-y-4">
            {error && <Alert>{error}</Alert>}
            <Field label="Category" required><select className={inputCls} value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })} autoFocus><option value="">Choose…</option>{cats.filter((c) => c.status !== 0 || String(c.id) === form.category_id).map((c) => <option key={c.id} value={c.id}>{c.category_name}</option>)}</select></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Date" required><input type="date" className={inputCls} value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} /></Field>
              <Field label="Amount" required><input type="number" min="0" step="any" className={inputCls} value={form.expense_amt} onChange={(e) => setForm({ ...form, expense_amt: e.target.value })} /></Field>
            </div>
            <Field label="Spent on / paid to"><input className={inputCls} value={form.expense_for} maxLength={100} onChange={(e) => setForm({ ...form, expense_for: e.target.value })} /></Field>
            <Field label="Reference no."><input className={inputCls} value={form.reference_no} maxLength={50} onChange={(e) => setForm({ ...form, reference_no: e.target.value })} /></Field>
            <Field label="Note"><textarea className={inputCls} rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
            <button type="submit" className="hidden" />
          </form>
        </Modal>
      )}
      {deleting && <ConfirmDialog title="Delete expense?" message={<>Delete expense <b>{deleting.expense_code}</b> of {site.money(deleting.expense_amt)}?</>} busy={busy} onConfirm={remove} onCancel={() => setDeleting(null)} />}
    </div>
  )
}
