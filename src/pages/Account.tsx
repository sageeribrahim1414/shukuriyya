import { useState, type FormEvent } from 'react'
import { CheckCircle2, KeyRound } from 'lucide-react'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { Spinner } from '../components/Brand'

export default function Account() {
  const { profile, session, refreshProfile } = useAuth()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setDone(false)
    if (pw.length < 8) return setError('Use at least 8 characters.')
    if (pw !== pw2) return setError('The two passwords do not match.')
    setBusy(true)
    const { error: err } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (err) return setError(err.message)
    await supabase.rpc('password_changed')
    void refreshProfile()
    setPw('')
    setPw2('')
    setDone(true)
  }

  const rows: [string, string][] = [
    ['Username', profile?.username ?? '—'],
    ['Email', session?.user.email ?? profile?.email ?? '—'],
    ['Role', profile?.role_name ?? '—'],
  ]

  return (
    <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-2">
      <section className="rounded-[var(--radius-card)] bg-white p-6 shadow-card">
        <h2 className="text-sm font-semibold text-slate-900">Your details</h2>
        <dl className="mt-4 divide-y divide-slate-100">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-3 text-sm">
              <dt className="text-slate-500">{k}</dt>
              <dd className="truncate font-medium text-slate-800">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <form onSubmit={onSubmit} className="space-y-4 rounded-[var(--radius-card)] bg-white p-6 shadow-card">
        <h2 className="text-sm font-semibold text-slate-900">Change password</h2>
        {error && <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p>}
        {done && (
          <p role="status" className="flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
            <CheckCircle2 className="h-4 w-4" /> Password updated.
          </p>
        )}
        {[['New password', pw, setPw], ['Confirm new password', pw2, setPw2]].map(([label, val, set]) => (
          <label key={label as string} className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-700">{label as string}</span>
            <input
              type="password"
              autoComplete="new-password"
              value={val as string}
              onChange={(e) => (set as (v: string) => void)(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-100"
            />
          </label>
        ))}
        <button type="submit" disabled={busy || !pw} className="flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
          {busy ? <Spinner className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />} Update password
        </button>
      </form>
    </div>
  )
}
