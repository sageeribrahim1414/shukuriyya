import { useEffect, useState, type FormEvent } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useResource, type Row } from '../../lib/useResource'
import { clearCache } from '../../lib/cache'
import { useAuth } from '../../auth/useAuth'
import { useToast } from '../../components/toast'
import { DataTable, StatusSwitch, type Column } from '../../components/DataTable'
import { Alert, Badge, Button, ConfirmDialog, Field, Modal, PageHeader, inputCls } from '../../components/ui'

interface Form { id: number | null; name: string; rate: string; isGroup: boolean; members: number[] }
const blank: Form = { id: null, name: '', rate: '', isGroup: false, members: [] }

export default function TaxPage() {
  const { can } = useAuth()
  const toast = useToast()
  const res = useResource({ table: 'db_tax', searchCols: ['tax_name'], order: { col: 'id', asc: true } })
  const [singles, setSingles] = useState<Row[]>([])
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<Row | null>(null)

  // Single (non-group) taxes: used as group members and for display.
  useEffect(() => {
    supabase.from('db_tax').select('id, tax_name, tax, group_bit').or('group_bit.is.null,group_bit.eq.0').order('tax_name').limit(500)
      .then(({ data }) => setSingles((data ?? []) as Row[]))
  }, [res.rows])

  const nameOf = (id: number) => singles.find((s) => s.id === id)?.tax_name ?? `#${id}`
  const sumOf = (ids: number[]) => ids.reduce((t, id) => t + Number(singles.find((s) => s.id === id)?.tax ?? 0), 0)

  function openEdit(r: Row) {
    setError(null)
    setForm({
      id: r.id, name: r.tax_name ?? '', rate: String(r.tax ?? ''), isGroup: r.group_bit === 1,
      members: r.subtax_ids ? String(r.subtax_ids).split(',').map(Number).filter(Boolean) : [],
    })
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setError(null)
    const name = form.name.trim()
    if (!name) return setError('Enter a tax name.')
    let rate: number
    if (form.isGroup) {
      if (form.members.length < 2) return setError('Choose at least two taxes for a group.')
      rate = Math.round(sumOf(form.members) * 100) / 100
    } else {
      rate = Number(form.rate)
      if (form.rate === '' || Number.isNaN(rate) || rate < 0 || rate > 100) return setError('Enter a rate between 0 and 100.')
    }
    const row = { tax_name: name, tax: rate, group_bit: form.isGroup ? 1 : null, subtax_ids: form.isGroup ? form.members.join(',') : null }
    setBusy(true)
    const out = form.id == null ? await supabase.from('db_tax').insert({ ...row, status: 1, undelete_bit: 0 }) : await supabase.from('db_tax').update(row).eq('id', form.id)
    setBusy(false)
    if (out.error) return setError(out.error.message)
    toast(form.id == null ? 'Tax added' : 'Tax saved')
    setForm(null)
    clearCache()
    res.reload()
  }

  async function setStatus(r: Row, on: boolean) {
    const { error: err } = await supabase.from('db_tax').update({ status: on ? 1 : 0 }).eq('id', r.id)
    if (err) return toast(err.message, 'error')
    clearCache()
    res.reload()
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error: err, count } = await supabase.from('db_tax').delete({ count: 'exact' }).eq('id', deleting.id)
    setBusy(false)
    if (err) return toast(err.message, 'error')
    if (!count) return toast("That tax couldn't be deleted.", 'error')
    toast('Tax deleted')
    setDeleting(null)
    clearCache()
    res.reload()
  }

  const columns: Column[] = [
    { header: 'Name', sortKey: 'tax_name', render: (r) => <span className="font-medium text-slate-900">{r.tax_name}</span> },
    { header: 'Rate', sortKey: 'tax', render: (r) => <span className="tabular-nums">{Number(r.tax ?? 0).toFixed(2)}%</span> },
    {
      header: 'Type', render: (r) => r.group_bit === 1
        ? <span title={String(r.subtax_ids)}><Badge tone="violet">Group</Badge> <span className="ml-1 text-xs text-slate-500">{String(r.subtax_ids).split(',').map((i) => nameOf(Number(i))).join(' + ')}</span></span>
        : <Badge tone="slate">Single</Badge>,
    },
    {
      header: 'Status', sortKey: 'status', render: (r) => (
        <div className="flex items-center gap-2">
          <StatusSwitch on={r.status !== 0} disabled={!can('tax_edit')} label="Toggle tax status" onChange={(v) => setStatus(r, v)} />
          <span className="text-xs text-slate-500">{r.status !== 0 ? 'Active' : 'Inactive'}</span>
        </div>
      ),
    },
    {
      header: 'Actions', align: 'right', render: (r) => (
        <div className="flex justify-end gap-1">
          {can('tax_edit') && <button onClick={() => openEdit(r)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><Pencil className="h-4 w-4" /> Edit</button>}
          {can('tax_delete') && r.undelete_bit !== 1 && <button onClick={() => setDeleting(r)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Delete tax"><Trash2 className="h-4 w-4" /></button>}
        </div>
      ),
    },
  ]

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Tax" subtitle="Tax rates used on items. A group combines several taxes into one." actions={can('tax_add') && <Button onClick={() => { setError(null); setForm({ ...blank }) }}><Plus className="h-4 w-4" /> New tax</Button>} />
      <DataTable res={res} columns={columns} searchPlaceholder="Search taxes…" empty="No taxes yet." />

      {form && (
        <Modal title={form.id == null ? 'New tax' : 'Edit tax'} onClose={() => setForm(null)}
          footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button busy={busy} onClick={(e) => save(e as unknown as FormEvent)}>Save</Button></>}>
          <form onSubmit={save} className="space-y-4">
            {error && <Alert>{error}</Alert>}
            <Field label="Tax name" required><input className={inputCls} value={form.name} maxLength={50} autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <label className="flex items-center gap-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={form.isGroup} onChange={(e) => setForm({ ...form, isGroup: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
              This is a tax group (combines several taxes)
            </label>
            {form.isGroup ? (
              <Field label="Taxes in this group" hint={`Combined rate: ${sumOf(form.members).toFixed(2)}%`}>
                <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
                  {singles.filter((s) => s.id !== form.id).map((s) => (
                    <label key={s.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                      <input type="checkbox" checked={form.members.includes(s.id)} className="h-4 w-4 rounded border-slate-300 text-brand-600"
                        onChange={(e) => setForm({ ...form, members: e.target.checked ? [...form.members, s.id] : form.members.filter((m) => m !== s.id) })} />
                      {s.tax_name} <span className="text-slate-400">({Number(s.tax).toFixed(2)}%)</span>
                    </label>
                  ))}
                </div>
              </Field>
            ) : (
              <Field label="Rate (%)" required><input className={inputCls} type="number" step="any" min="0" max="100" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></Field>
            )}
            <button type="submit" className="hidden" />
          </form>
        </Modal>
      )}

      {deleting && <ConfirmDialog title="Delete tax?" message={<>Delete <b>{deleting.tax_name}</b>? If it is used by items, sales, purchases or a tax group you'll be told and can set it to Inactive instead.</>} busy={busy} onConfirm={remove} onCancel={() => setDeleting(null)} />}
    </div>
  )
}
