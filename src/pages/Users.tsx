import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronDown, Copy, KeyRound, Pencil, Plus, RefreshCw, Search, ShieldCheck, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/useAuth'
import { useToast } from '../components/toast'
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Modal, PageHeader, inputCls } from '../components/ui'
import { FullScreenLoader } from '../components/Brand'
import { PERMISSION_GROUPS } from '../config/permissions'

interface Staff {
  id: number; username: string; firstname: string | null; lastname: string | null; email: string | null; mobile: string | null
  role_id: number | null; role_name: string | null; is_super: boolean; status: number | null
  login_state: 'linked' | 'login_exists' | 'no_login'; must_change: boolean
}
interface RoleOpt { id: number; role_name: string | null; is_super: boolean }
interface Form { id: number | null; username: string; firstname: string; lastname: string; email: string; mobile: string; role_id: string; active: boolean; makeLogin: boolean; password: string }
const blank: Form = { id: null, username: '', firstname: '', lastname: '', email: '', mobile: '', role_id: '', active: true, makeLogin: true, password: '' }

function friendly(msg: string) {
  if (msg.includes('db_users_username_uq')) return 'That username is already taken.'
  if (msg.includes('db_users_email_uq')) return 'Another staff member already uses that email.'
  if (msg.includes('row-level security')) return "You don't have permission to do that."
  return msg
}

/** A readable password the administrator can say or write down (no look-alike characters). */
function generatePassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint32Array(12))
  return Array.from(bytes, (b) => chars[b % chars.length]).join('')
}

const LABEL = new Map(PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => [i.key, `${g.title}: ${i.label}`] as const)))

/** What the chosen role allows, in plain words (read-only: roles are edited on their own page). */
function RolePreview({ roleId, canEditRoles }: { roleId: number; canEditRoles: boolean }) {
  const [keys, setKeys] = useState<string[] | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let alive = true
    setKeys(null)
    supabase.from('db_permissions').select('permissions').eq('role_id', roleId).then(({ data, error }) => { if (alive) setKeys(error ? [] : (data ?? []).map((r) => String(r.permissions))) })
    return () => { alive = false }
  }, [roleId])
  if (keys === null) return null
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-3 text-left text-slate-700" aria-expanded={open}>
        <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-brand-600" /> This role allows <b>{keys.length}</b> thing{keys.length === 1 ? '' : 's'}</span>
        <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="mt-2 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs text-slate-500">
          {keys.length === 0 ? <li>No permissions yet.</li> : keys.map((k) => <li key={k}>{LABEL.get(k) ?? k}</li>)}
        </ul>
      )}
      {canEditRoles && <p className="mt-2 text-xs text-slate-500">To change what a role can do, open <Link to={`/roles/${roleId}`} className="font-medium text-brand-700 underline">Roles &amp; Permissions</Link>.</p>}
    </div>
  )
}

function PasswordField({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Field label="Temporary password" required hint={hint ?? 'They will be asked to choose their own at their first sign-in.'}>
      <div className="flex gap-2">
        <input className={`${inputCls} font-mono`} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" spellCheck={false} />
        <Button type="button" variant="secondary" onClick={() => onChange(generatePassword())} title="Make one up for me"><RefreshCw className="h-4 w-4" /> Generate</Button>
        <Button type="button" variant="secondary" disabled={!value} onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }} aria-label="Copy password">
          {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
        </Button>
      </div>
    </Field>
  )
}

export default function Users() {
  const { can, profile } = useAuth()
  const toast = useToast()
  const [staff, setStaff] = useState<Staff[] | null>(null)
  const [roles, setRoles] = useState<RoleOpt[]>([])
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [form, setForm] = useState<Form | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<Staff | null>(null)
  const [pwFor, setPwFor] = useState<{ user: Staff; password: string } | null>(null)
  const [handover, setHandover] = useState<{ name: string; email: string; password: string } | null>(null)

  const load = useCallback(async () => {
    const [s, r] = await Promise.all([
      supabase.rpc('list_staff'),
      supabase.from('db_roles').select('id, role_name, is_super').order('id'),
    ])
    if (s.error) return setError(s.error.message)
    setStaff(s.data as Staff[])
    setRoles((r.data ?? []) as RoleOpt[])
  }, [])
  useEffect(() => { void load() }, [load])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (staff ?? []).filter((u) => !t || [u.username, u.firstname, u.lastname, u.email, u.mobile, u.role_name].some((v) => v?.toLowerCase().includes(t)))
  }, [staff, q])

  const pickable = roles.filter((r) => profile?.is_super || !r.is_super)
  const locked = (u: Staff) => u.is_super && !profile?.is_super // only a Super Admin may touch a Super Admin
  const isMe = (u: Staff) => u.id === profile?.id

  function openEdit(u: Staff) {
    setFormError(null)
    setForm({ ...blank, id: u.id, username: u.username, firstname: u.firstname ?? '', lastname: u.lastname ?? '', email: u.email ?? '', mobile: u.mobile ?? '', role_id: u.role_id ? String(u.role_id) : '', active: u.status !== 0, makeLogin: false })
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setFormError(null)
    const username = form.username.trim()
    const email = form.email.trim().toLowerCase()
    if (!username) return setFormError('Enter a username.')
    if (!/^\S+@\S+\.\S+$/.test(email)) return setFormError('Enter a valid email. It is what the person signs in with.')
    if (!form.role_id) return setFormError('Choose a role.')
    if (form.id == null && form.makeLogin && form.password.length < 8) return setFormError('The temporary password needs at least 8 characters.')
    setBusy(true)
    if (form.id == null) {
      const { error: err } = await supabase.rpc('create_staff', {
        p: { username, email, firstname: form.firstname.trim(), lastname: form.lastname.trim(), mobile: form.mobile.trim(), role_id: Number(form.role_id), make_login: form.makeLogin, password: form.makeLogin ? form.password : null },
      })
      setBusy(false)
      if (err) return setFormError(friendly(err.message))
      toast('Staff member added')
      if (form.makeLogin) setHandover({ name: username, email, password: form.password })
    } else {
      const { error: err } = await supabase.from('db_users').update({
        username, email, firstname: form.firstname.trim() || null, lastname: form.lastname.trim() || null,
        mobile: form.mobile.trim() || null, role_id: Number(form.role_id), status: form.active ? 1 : 0,
      }).eq('id', form.id)
      setBusy(false)
      if (err) return setFormError(friendly(err.message))
      toast('Changes saved')
    }
    setForm(null)
    void load()
  }

  async function setPassword() {
    if (!pwFor) return
    if (pwFor.password.length < 8) return toast('The temporary password needs at least 8 characters.', 'error')
    setBusy(true)
    const { error: err } = await supabase.rpc('set_staff_password', { p_user_id: pwFor.user.id, p_password: pwFor.password })
    setBusy(false)
    if (err) return toast(friendly(err.message), 'error')
    setHandover({ name: pwFor.user.username, email: pwFor.user.email ?? '', password: pwFor.password })
    setPwFor(null)
    void load()
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error: err } = await supabase.rpc('delete_staff', { p_id: deleting.id })
    setBusy(false)
    if (err) return toast(friendly(err.message), 'error')
    toast(`${deleting.username} removed`)
    setDeleting(null)
    void load()
  }

  if (error) return <Alert>{error}</Alert>
  if (!staff) return <FullScreenLoader />

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Users"
        subtitle="People who can sign in, and the role that decides what they can do."
        actions={can('users_add') && <Button onClick={() => { setFormError(null); setForm({ ...blank, password: generatePassword() }) }}><Plus className="h-4 w-4" /> New user</Button>}
      />

      <Card className="overflow-hidden">
        <div className="border-b border-slate-100 p-4">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className={`${inputCls} pl-9`} placeholder="Search users…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {shown.length === 0 ? <EmptyState>No users match.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[50rem] text-left text-sm">
              <thead className="bg-slate-50/60 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">User</th>
                  <th className="px-3 py-3 font-medium">Role</th>
                  <th className="px-3 py-3 font-medium">Sign-in</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((u) => {
                  const full = [u.firstname, u.lastname].filter(Boolean).join(' ')
                  const l = u.login_state === 'no_login'
                    ? { tone: 'amber' as const, text: 'No sign-in yet', title: 'Press the key button to create their sign-in.' }
                    : u.must_change
                      ? { tone: 'blue' as const, text: 'Temporary password', title: 'They will choose their own password at their next sign-in.' }
                      : u.login_state === 'linked'
                        ? { tone: 'green' as const, text: 'Can sign in', title: 'Their sign-in is connected to this profile.' }
                        : { tone: 'blue' as const, text: 'Ready', title: 'A sign-in with this email exists. It connects at their first sign-in.' }
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/50">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700">{u.username.charAt(0).toUpperCase()}</span>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-900">{u.username}{isMe(u) && <span className="ml-2 text-xs font-normal text-slate-400">(you)</span>}</p>
                            <p className="truncate text-xs text-slate-500">{[full, u.email].filter(Boolean).join(' · ') || '—'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3.5">{u.role_name ? <Badge tone={u.is_super ? 'violet' : 'blue'}>{u.role_name}</Badge> : <Badge tone="red">No role</Badge>}</td>
                      <td className="px-3 py-3.5"><span title={l.title}><Badge tone={l.tone}>{l.text}</Badge></span></td>
                      <td className="px-3 py-3.5"><Badge tone={u.status === 0 ? 'slate' : 'green'}>{u.status === 0 ? 'Inactive' : 'Active'}</Badge></td>
                      <td className="px-5 py-3.5">
                        <div className="flex justify-end gap-1">
                          {can('users_edit') && !locked(u) && !isMe(u) && u.email && (
                            <button onClick={() => setPwFor({ user: u, password: generatePassword() })} className="rounded-lg p-2 text-slate-400 hover:bg-amber-50 hover:text-amber-600" aria-label={u.login_state === 'no_login' ? `Create a sign-in for ${u.username}` : `Set a new password for ${u.username}`} title={u.login_state === 'no_login' ? 'Create their sign-in' : 'Set a new password'}><KeyRound className="h-4 w-4" /></button>
                          )}
                          {can('users_edit') && !locked(u) && (
                            <button onClick={() => openEdit(u)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><Pencil className="h-4 w-4" /> Edit</button>
                          )}
                          {can('users_delete') && !locked(u) && !isMe(u) && !u.is_super && (
                            <button onClick={() => setDeleting(u)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${u.username}`}><Trash2 className="h-4 w-4" /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {form && (
        <Modal
          title={form.id == null ? 'New user' : 'Edit user'}
          onClose={() => setForm(null)}
          wide
          footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button busy={busy} onClick={(e) => save(e as unknown as FormEvent)}>{form.id == null ? 'Add user' : 'Save'}</Button></>}
        >
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            {formError && <div className="sm:col-span-2"><Alert>{formError}</Alert></div>}
            <Field label="Username" required><input className={inputCls} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoFocus /></Field>
            <Field label="Email" required hint="They sign in with this email."><input type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="First name"><input className={inputCls} value={form.firstname} onChange={(e) => setForm({ ...form, firstname: e.target.value })} /></Field>
            <Field label="Last name"><input className={inputCls} value={form.lastname} onChange={(e) => setForm({ ...form, lastname: e.target.value })} /></Field>
            <Field label="Mobile"><input className={inputCls} value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} /></Field>
            <Field label="Role (what they can do)" required>
              <select className={inputCls} value={form.role_id} onChange={(e) => setForm({ ...form, role_id: e.target.value })}>
                <option value="">Choose a role…</option>
                {pickable.map((r) => <option key={r.id} value={r.id}>{r.role_name}</option>)}
              </select>
            </Field>
            <div className="sm:col-span-2">
              {form.role_id
                ? <RolePreview roleId={Number(form.role_id)} canEditRoles={can('roles_view', 'roles_edit')} />
                : can('roles_add') && <p className="text-xs text-slate-500">Need a new kind of access? <Link to="/roles/new" className="font-medium text-brand-700 underline">Create a role</Link> first, then come back.</p>}
            </div>

            {form.id == null && (
              <div className="space-y-3 rounded-xl border border-slate-200 p-4 sm:col-span-2">
                <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
                  <input type="checkbox" checked={form.makeLogin} onChange={(e) => setForm({ ...form, makeLogin: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                  Create their sign-in now
                </label>
                {form.makeLogin
                  ? <PasswordField value={form.password} onChange={(v) => setForm({ ...form, password: v })} hint="Give them this password (you will see it once more after saving). They are asked to choose their own at their first sign-in." />
                  : <p className="text-xs text-slate-500">Only the profile is added. You can create the sign-in later with the key button on their row.</p>}
              </div>
            )}
            {form.id != null && (
              <label className="flex items-center gap-2.5 text-sm text-slate-700 sm:col-span-2">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                Active (inactive users can't use the app)
              </label>
            )}
            <button type="submit" className="hidden" />
          </form>
        </Modal>
      )}

      {pwFor && (
        <Modal
          title={pwFor.user.login_state === 'no_login' ? `Create a sign-in for ${pwFor.user.username}` : `New password for ${pwFor.user.username}`}
          onClose={() => setPwFor(null)}
          footer={<><Button variant="secondary" onClick={() => setPwFor(null)}>Cancel</Button><Button busy={busy} onClick={setPassword}>{pwFor.user.login_state === 'no_login' ? 'Create sign-in' : 'Set password'}</Button></>}
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-600">{pwFor.user.login_state === 'no_login' ? <>This lets <b>{pwFor.user.email}</b> sign in.</> : <>This replaces the password of <b>{pwFor.user.email}</b> and signs them out of their other devices.</>}</p>
            <PasswordField value={pwFor.password} onChange={(v) => setPwFor({ ...pwFor, password: v })} />
          </div>
        </Modal>
      )}

      {handover && (
        <Modal title="Give these details to the person" onClose={() => setHandover(null)} footer={<Button onClick={() => setHandover(null)}>Done</Button>}>
          <div className="space-y-4 text-sm">
            <p className="text-slate-600">No email is sent. Tell <b>{handover.name}</b> to open the app and sign in with:</p>
            <dl className="space-y-2 rounded-xl bg-slate-50 p-4">
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Email</dt><dd className="font-medium text-slate-900">{handover.email}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Temporary password</dt><dd className="font-mono font-semibold text-slate-900">{handover.password}</dd></div>
            </dl>
            <Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(`Email: ${handover.email}\nTemporary password: ${handover.password}`).then(() => toast('Copied'))}><Copy className="h-4 w-4" /> Copy both</Button>
            <Alert tone="info">At their first sign-in they will be asked to choose a password of their own. This temporary one will not work after that. It is not shown again.</Alert>
          </div>
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title="Remove user?"
          message={<>This removes <b>{deleting.username}</b> and their sign-in, so they can no longer open the app. Records they created keep their name. To stop access only for a while, set them to Inactive instead.</>}
          confirmLabel="Remove"
          busy={busy}
          onConfirm={remove}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
