import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Crown, Pencil, Plus, Shield, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/useAuth'
import { useToast } from '../components/toast'
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, PageHeader } from '../components/ui'
import { FullScreenLoader } from '../components/Brand'

interface Role { id: number; role_name: string | null; description: string | null; status: number | null; is_super: boolean }

export default function Roles() {
  const { can } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [roles, setRoles] = useState<Role[] | null>(null)
  const [permCount, setPermCount] = useState<Record<number, number>>({})
  const [staffCount, setStaffCount] = useState<Record<number, number> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Role | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [r, p] = await Promise.all([
      supabase.from('db_roles').select('id, role_name, description, status, is_super').order('id'),
      supabase.from('db_permissions').select('role_id').limit(5000),
    ])
    if (r.error) return setError(r.error.message)
    setRoles(r.data as Role[])
    const pc: Record<number, number> = {}
    for (const row of p.data ?? []) pc[row.role_id as number] = (pc[row.role_id as number] ?? 0) + 1
    setPermCount(pc)
    const s = await supabase.rpc('list_staff') // only allowed for people who can view users
    if (!s.error) {
      const sc: Record<number, number> = {}
      for (const u of (s.data ?? []) as { role_id: number | null }[]) if (u.role_id != null) sc[u.role_id] = (sc[u.role_id] ?? 0) + 1
      setStaffCount(sc)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error: err } = await supabase.rpc('delete_role', { p_id: deleting.id })
    setBusy(false)
    if (err) { toast(err.message, 'error'); return }
    toast(`Role "${deleting.role_name}" deleted`)
    setDeleting(null)
    void load()
  }

  if (error) return <Alert>{error}</Alert>
  if (!roles) return <FullScreenLoader />

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Roles & Permissions"
        subtitle="Create roles and choose exactly what each one is allowed to do."
        actions={can('roles_add') && <Button onClick={() => navigate('/roles/new')}><Plus className="h-4 w-4" /> New role</Button>}
      />
      <Card className="overflow-hidden">
        {roles.length === 0 ? <EmptyState>No roles yet.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Role</th>
                  <th className="px-3 py-3 font-medium">Description</th>
                  <th className="px-3 py-3 text-center font-medium">Privileges</th>
                  <th className="px-3 py-3 text-center font-medium">Staff</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {roles.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/50">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${r.is_super ? 'bg-violet-50 text-violet-600' : 'bg-brand-50 text-brand-600'}`}>
                          {r.is_super ? <Crown className="h-4 w-4" /> : <Shield className="h-4 w-4" />}
                        </span>
                        <span className="font-medium text-slate-900">{r.role_name}</span>
                        {r.is_super && <Badge tone="violet">Full access</Badge>}
                      </div>
                    </td>
                    <td className="max-w-[16rem] truncate px-3 py-3.5 text-slate-500">{r.description || '—'}</td>
                    <td className="px-3 py-3.5 text-center tabular-nums text-slate-700">{r.is_super ? 'All' : (permCount[r.id] ?? 0)}</td>
                    <td className="px-3 py-3.5 text-center tabular-nums text-slate-700">{staffCount ? (staffCount[r.id] ?? 0) : '—'}</td>
                    <td className="px-5 py-3.5">
                      <div className="flex justify-end gap-1">
                        <Link to={`/roles/${r.id}`} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50">
                          <Pencil className="h-4 w-4" /> {r.is_super || !can('roles_edit') ? 'View' : 'Edit'}
                        </Link>
                        {can('roles_delete') && !r.is_super && (
                          <button onClick={() => setDeleting(r)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${r.role_name}`}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {deleting && (
        <ConfirmDialog
          title="Delete role?"
          message={<>This permanently deletes <b>{deleting.role_name}</b> and its privileges. A role that still has staff assigned cannot be deleted.</>}
          busy={busy}
          onConfirm={remove}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
