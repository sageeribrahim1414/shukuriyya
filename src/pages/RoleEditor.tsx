import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Crown, Lock, Save } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/useAuth'
import { useToast } from '../components/toast'
import { ALL_PERMISSION_KEYS, PERMISSION_GROUPS } from '../config/permissions'
import { Alert, Button, Card, Field, PageHeader, inputCls } from '../components/ui'
import { FullScreenLoader } from '../components/Brand'

export default function RoleEditor() {
  const { id } = useParams()
  const isNew = !id
  const roleId = id ? Number(id) : null
  const { can, profile } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()

  const [loading, setLoading] = useState(!isNew)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [active, setActive] = useState(true)
  const [isSuper, setIsSuper] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [original, setOriginal] = useState<Set<string>>(new Set())
  const [extra, setExtra] = useState<string[]>([]) // stored keys the editor doesn't list: kept untouched
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (isNew || roleId == null) return
    let alive = true
    ;(async () => {
      const [r, p] = await Promise.all([
        supabase.from('db_roles').select('role_name, description, status, is_super').eq('id', roleId).maybeSingle(),
        supabase.from('db_permissions').select('permissions').eq('role_id', roleId).limit(2000),
      ])
      if (!alive) return
      if (r.error || !r.data) { setError(r.error?.message ?? 'Role not found.'); setLoading(false); return }
      const keys = (p.data ?? []).map((x) => x.permissions as string)
      setName(r.data.role_name ?? '')
      setDescription(r.data.description ?? '')
      setActive(r.data.status !== 0)
      setIsSuper(r.data.is_super)
      setSelected(new Set(keys.filter((k) => ALL_PERMISSION_KEYS.includes(k))))
      setOriginal(new Set(keys))
      setExtra(keys.filter((k) => !ALL_PERMISSION_KEYS.includes(k)))
      setLoading(false)
    })()
    return () => { alive = false }
  }, [isNew, roleId])

  const mayEdit = !isSuper && (isNew ? can('roles_add') : can('roles_edit'))
  // You can only grant what you hold yourself (Super Admin can grant anything). Existing grants stay editable.
  const grantable = (key: string) => profile?.is_super || can(key) || original.has(key)

  const toggle = (key: string, on: boolean) =>
    setSelected((s) => { const n = new Set(s); if (on) n.add(key); else n.delete(key); return n })
  const toggleGroup = (keys: string[], on: boolean) =>
    setSelected((s) => { const n = new Set(s); for (const k of keys) if (grantable(k)) { if (on) n.add(k); else n.delete(k) } return n })

  const total = useMemo(() => (isSuper ? ALL_PERMISSION_KEYS.length : selected.size), [isSuper, selected])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!name.trim()) return setError('Enter a role name.')
    setBusy(true)
    const { error: err } = await supabase.rpc('save_role', {
      p_id: roleId, p_name: name, p_description: description, p_status: active ? 1 : 0,
      p_permissions: [...selected, ...extra],
    })
    setBusy(false)
    if (err) { setError(err.message); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    toast(isNew ? 'Role created' : 'Role saved')
    navigate('/roles')
  }

  if (loading) return <FullScreenLoader />

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-5xl pb-24">
      <Link to="/roles" className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Back to roles
      </Link>
      <PageHeader title={isNew ? 'New role' : isSuper ? 'Super Admin role' : `Edit role`} subtitle={isSuper ? 'Full access to everything. This role is fixed.' : 'Tick what people with this role are allowed to do.'} />

      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {isSuper && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-violet-100 bg-violet-50 px-4 py-3 text-sm text-violet-800">
          <Crown className="mt-0.5 h-4 w-4 shrink-0" /> Super Admins can do everything, including managing other roles and users. This role can't be edited or deleted.
        </div>
      )}
      {!isSuper && !mayEdit && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" /> You can view this role but your own role doesn't allow changing it.
        </div>
      )}

      <Card className="mb-5 grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
        <Field label="Role name" required>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} disabled={!mayEdit} placeholder="e.g. Cashier" autoFocus={isNew} />
        </Field>
        <Field label="Status">
          <label className="flex h-[2.65rem] items-center gap-2.5 rounded-xl border border-slate-200 px-3 text-sm">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} disabled={!mayEdit} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
            Active
          </label>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Description">
            <textarea className={inputCls} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} disabled={!mayEdit} placeholder="What is this role for?" />
          </Field>
        </div>
      </Card>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">Privileges <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{isSuper ? 'All' : total} selected</span></h3>
        {mayEdit && (
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="!px-3 !py-1.5 !text-xs" onClick={() => toggleGroup(ALL_PERMISSION_KEYS, true)}>Select all</Button>
            <Button type="button" variant="secondary" className="!px-3 !py-1.5 !text-xs" onClick={() => toggleGroup(ALL_PERMISSION_KEYS, false)}>Clear all</Button>
          </div>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {PERMISSION_GROUPS.map((g) => {
          const keys = g.items.map((i) => i.key)
          const count = isSuper ? keys.length : keys.filter((k) => selected.has(k)).length
          const groupable = keys.filter(grantable)
          const allOn = count === keys.length
          return (
            <Card key={g.id} className="p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">{g.title}</h4>
                  {g.hint && <p className="text-xs text-amber-600">{g.hint}</p>}
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-500">
                  <input
                    type="checkbox"
                    checked={allOn}
                    ref={(el) => { if (el) el.indeterminate = count > 0 && !allOn }}
                    disabled={!mayEdit || groupable.length === 0}
                    onChange={(e) => toggleGroup(keys, e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-brand-600"
                  />
                  All
                </label>
              </div>
              <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
                {g.items.map((it) => {
                  const ok = grantable(it.key)
                  return (
                    <label key={it.key} title={!ok && mayEdit ? "You can't grant a privilege you don't have yourself" : undefined}
                      className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm ${mayEdit && ok ? 'cursor-pointer hover:bg-slate-50' : 'cursor-default'} ${ok || isSuper ? 'text-slate-700' : 'text-slate-400'}`}>
                      <input
                        type="checkbox"
                        checked={isSuper || selected.has(it.key)}
                        disabled={!mayEdit || !ok}
                        onChange={(e) => toggle(it.key, e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600"
                      />
                      {it.label}
                    </label>
                  )
                })}
              </div>
            </Card>
          )
        })}
      </div>

      {mayEdit && (
        <div className="no-print fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:left-64">
          <div className="mx-auto flex max-w-5xl items-center justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => navigate('/roles')}>Cancel</Button>
            <Button type="submit" busy={busy}><Save className="h-4 w-4" /> {isNew ? 'Create role' : 'Save changes'}</Button>
          </div>
        </div>
      )}
    </form>
  )
}
