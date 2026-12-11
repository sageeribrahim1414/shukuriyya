import { useState, type FormEvent } from 'react'
import { Eye, EyeOff, KeyRound, LogOut } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/useAuth'
import { BrandMark, Spinner } from '../components/Brand'
import { Alert } from '../components/ui'
import ThemeToggle from '../theme/ThemeToggle'

/** Shown instead of the app when an administrator gave this person a temporary password. */
export default function ForcedPassword() {
  const { profile, refreshProfile, signOut } = useAuth()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (pw.length < 8) return setError('Use at least 8 characters.')
    if (pw !== pw2) return setError('The two passwords do not match.')
    setBusy(true)
    const { error: err } = await supabase.auth.updateUser({ password: pw })
    if (err) { setBusy(false); return setError(err.message.includes('same') ? 'Choose a password different from the temporary one.' : err.message) }
    await supabase.rpc('password_changed')
    await refreshProfile()
    setBusy(false)
  }

  const field = 'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-900 outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-100'
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-page px-4 py-10">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <div className="rise w-full max-w-md rounded-[var(--radius-card)] bg-white p-7 shadow-card sm:p-9">
        <BrandMark className="mb-5 h-12 w-12" />
        <p className="flex items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-brand-600"><KeyRound className="h-3.5 w-3.5" /> One quick step</p>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Choose your own password</h1>
        <p className="mt-1.5 text-sm text-slate-500">Welcome{profile?.firstname || profile?.username ? `, ${profile?.firstname || profile?.username}` : ''}. The password you were given is only temporary. Pick one that only you know.</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          {error && <Alert>{error}</Alert>}
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-800">New password</span>
            <span className="relative block">
              <input type={show ? 'text' : 'password'} autoComplete="new-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} className={`${field} pr-11`} />
              <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-600" aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff className="h-[1.1rem] w-[1.1rem]" /> : <Eye className="h-[1.1rem] w-[1.1rem]" />}</button>
            </span>
            <span className="mt-1 block text-xs text-slate-500">At least 8 characters.</span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-800">Type it again</span>
            <input type={show ? 'text' : 'password'} autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} className={field} />
          </label>
          <button type="submit" disabled={busy || !pw || !pw2} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-3 text-sm font-semibold text-white shadow-brand transition hover:bg-brand-700 focus:outline-none focus:ring-4 focus:ring-brand-200 disabled:opacity-60 disabled:shadow-none">
            {busy && <Spinner className="h-4 w-4" />} Save and continue
          </button>
        </form>
        <button onClick={() => void signOut()} className="mx-auto mt-5 flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"><LogOut className="h-4 w-4" /> Sign out</button>
      </div>
    </div>
  )
}
