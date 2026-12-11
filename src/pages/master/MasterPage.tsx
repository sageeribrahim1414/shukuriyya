import { useEffect, useState, type FormEvent } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useResource, type Row } from '../../lib/useResource'
import { clearCache } from '../../lib/cache'
import { useAuth } from '../../auth/useAuth'
import { useToast } from '../../components/toast'
import { DataTable, StatusSwitch, type Column } from '../../components/DataTable'
import { Alert, Button, ConfirmDialog, Field, Modal, PageHeader, inputCls } from '../../components/ui'

export interface FieldDef {
  name: string
  label: string
  type?: 'text' | 'textarea' | 'number' | 'select'
  required?: boolean
  hint?: string
  maxLength?: number
  placeholder?: string
  /** Fixed choices for a select. */
  options?: { value: string; label: string }[]
  /** Or load the choices from another table. */
  optionsFrom?: { table: string; value: string; label: string }
}

export interface MasterConfig {
  title: string
  subtitle: string
  singular: string
  table: string
  perms: { add: string; edit: string; delete: string }
  columns: Column[]
  searchCols: string[]
  order: { col: string; asc?: boolean }
  fields: FieldDef[]
  /** Table has a status column (1 = active, 0 = inactive). */
  hasStatus?: boolean
  /** Rows (by id) that may never be deleted. */
  protectedIds?: number[]
  /** Adjust the values just before saving (e.g. fill a linked column). */
  beforeSave?: (values: Row, ctx: { options: Record<string, { value: string; label: string }[]> }) => Row
  /** Extra columns only on creation (e.g. who created it). */
  onCreate?: (ctx: { username: string }) => Row
}

type Options = Record<string, { value: string; label: string }[]>

export default function MasterPage({ cfg }: { cfg: MasterConfig }) {
  const { can, profile } = useAuth()
  const toast = useToast()
  const res = useResource({ table: cfg.table, searchCols: cfg.searchCols, order: cfg.order })
  const [editing, setEditing] = useState<{ id: number | null; values: Row } | null>(null)
  const [options, setOptions] = useState<Options>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<Row | null>(null)

  // Load choices for any select fed from another table.
  useEffect(() => {
    let alive = true
    for (const f of cfg.fields) {
      if (!f.optionsFrom) continue
      const { table, value, label } = f.optionsFrom
      supabase.from(table).select(`${value}, ${label}`).order(label).limit(1000).then(({ data }) => {
        if (alive && data) setOptions((o) => ({ ...o, [f.name]: (data as unknown as Row[]).map((r) => ({ value: String(r[value]), label: String(r[label]) })) }))
      })
    }
    return () => { alive = false }
  }, [cfg])

  const openNew = () => { setFormError(null); setEditing({ id: null, values: {} }) }
  const openEdit = (r: Row) => {
    setFormError(null)
    const v: Row = {}
    for (const f of cfg.fields) v[f.name] = r[f.name] ?? ''
    setEditing({ id: r.id, values: v })
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!editing) return
    setFormError(null)
    let row: Row = {}
    for (const f of cfg.fields) {
      const raw = editing.values[f.name]
      const s = typeof raw === 'string' ? raw.trim() : raw
      if (f.required && (s === '' || s == null)) return setFormError(`${f.label} is required.`)
      if (f.type === 'number') {
        if (s !== '' && s != null && Number.isNaN(Number(s))) return setFormError(`${f.label} must be a number.`)
        row[f.name] = s === '' || s == null ? null : Number(s)
      } else row[f.name] = s === '' || s == null ? null : s
    }
    if (cfg.beforeSave) row = cfg.beforeSave(row, { options })
    setBusy(true)
    const out = editing.id == null
      ? await supabase.from(cfg.table).insert({ ...row, ...(cfg.hasStatus ? { status: 1 } : {}), ...(cfg.onCreate?.({ username: profile?.username ?? '' }) ?? {}) })
      : await supabase.from(cfg.table).update(row).eq('id', editing.id)
    setBusy(false)
    if (out.error) return setFormError(out.error.message.includes('row-level security') ? "You don't have permission to do that." : out.error.message)
    toast(editing.id == null ? `${cfg.singular} added` : `${cfg.singular} saved`)
    setEditing(null)
    clearCache()
    res.reload()
  }

  async function setStatus(r: Row, on: boolean) {
    const { error } = await supabase.from(cfg.table).update({ status: on ? 1 : 0 }).eq('id', r.id)
    if (error) return toast(error.message, 'error')
    clearCache()
    res.reload()
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error, count } = await supabase.from(cfg.table).delete({ count: 'exact' }).eq('id', deleting.id)
    setBusy(false)
    if (error) return toast(error.message, 'error')
    if (!count) return toast("That record couldn't be deleted.", 'error')
    toast(`${cfg.singular} deleted`)
    setDeleting(null)
    clearCache()
    res.reload()
  }

  const canEdit = can(cfg.perms.edit)
  const columns: Column[] = [
    ...cfg.columns,
    ...(cfg.hasStatus ? [{
      header: 'Status', sortKey: 'status', render: (r: Row) => (
        <div className="flex items-center gap-2">
          <StatusSwitch on={r.status !== 0} disabled={!canEdit} label={`${r.status !== 0 ? 'Deactivate' : 'Activate'} ${cfg.singular}`} onChange={(v) => setStatus(r, v)} />
          <span className="text-xs text-slate-500">{r.status !== 0 ? 'Active' : 'Inactive'}</span>
        </div>
      ),
    }] : []),
    {
      header: 'Actions', align: 'right', render: (r) => (
        <div className="flex justify-end gap-1">
          {canEdit && <button onClick={() => openEdit(r)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><Pencil className="h-4 w-4" /> Edit</button>}
          {can(cfg.perms.delete) && !(cfg.protectedIds ?? []).includes(r.id) && (
            <button onClick={() => setDeleting(r)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${cfg.singular}`}><Trash2 className="h-4 w-4" /></button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={cfg.title} subtitle={cfg.subtitle} actions={can(cfg.perms.add) && <Button onClick={openNew}><Plus className="h-4 w-4" /> New {cfg.singular.toLowerCase()}</Button>} />
      <DataTable res={res} columns={columns} searchPlaceholder={`Search ${cfg.title.toLowerCase()}…`} empty={`No ${cfg.title.toLowerCase()} yet.`} />

      {editing && (
        <Modal
          title={editing.id == null ? `New ${cfg.singular.toLowerCase()}` : `Edit ${cfg.singular.toLowerCase()}`}
          onClose={() => setEditing(null)}
          footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button busy={busy} onClick={(e) => save(e as unknown as FormEvent)}>Save</Button></>}
        >
          <form onSubmit={save} className="space-y-4">
            {formError && <Alert>{formError}</Alert>}
            {cfg.fields.map((f, i) => {
              const val = editing.values[f.name] ?? ''
              const set = (v: string) => setEditing({ ...editing, values: { ...editing.values, [f.name]: v } })
              const opts = f.options ?? options[f.name] ?? []
              return (
                <Field key={f.name} label={f.label} required={f.required} hint={f.hint}>
                  {f.type === 'textarea' ? (
                    <textarea className={inputCls} rows={3} value={val} maxLength={f.maxLength} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} />
                  ) : f.type === 'select' ? (
                    <select className={inputCls} value={val} onChange={(e) => set(e.target.value)}>
                      <option value="">Choose…</option>
                      {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : (
                    <input className={inputCls} type={f.type === 'number' ? 'number' : 'text'} step="any" value={val} maxLength={f.maxLength} placeholder={f.placeholder} autoFocus={i === 0} onChange={(e) => set(e.target.value)} />
                  )}
                </Field>
              )
            })}
            <button type="submit" className="hidden" />
          </form>
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title={`Delete ${cfg.singular.toLowerCase()}?`}
          message={<>This permanently deletes this {cfg.singular.toLowerCase()}. If it is still in use you'll be told, and you can set it to Inactive instead.</>}
          busy={busy}
          onConfirm={remove}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
