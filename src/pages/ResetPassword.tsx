import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { KeyRound } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/useAuth'
import { BrandMark, FullScreenLoader, Spinner } from '../components/Brand'

/** Reached from the password-reset email link: choose a new password. */
export default function ResetPassword() {
  const { status } = useAuth()
  const navigate = useNavigate()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (status === 'loading') return <FullScreenLoader />

  // Without the link's recovery session there is nothing to reset.
  if (status !== 'recovery') {
    return (
      <div className="flex min-h-full items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-[var(--radius-card)] bg-white p-8 text-center shadow-card">
          <h1 className="text-lg font-semibold text-slate-900">This reset link is not valid</h1>
          <p className="mt-2 text-sm text-slate-500">It may have expired or already been used. Request a new one from the sign-in page.</p>
          <Link to="/login" className="mt-6 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">Go to sign in</Link>
        </div>
      </div>
    )
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (pw.length < 8) return setError('Use at least 8 characters.')
    if (pw !== pw2) return setError('The two passwords do not match.')
    setBusy(true)
    const { error: err } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (err) return setError(err.message)
    await supabase.auth.signOut()
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-5 rounded-[var(--radius-card)] bg-white p-8 shadow-card">
        <div className="flex items-center gap-3">
          <BrandMark />
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Choose a new password</h1>
            <p className="text-sm text-slate-500">You'll sign in again afterwards.</p>
          </div>
        </div>
        {error && <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p>}
        {[['New password', pw, setPw], ['Confirm new password', pw2, setPw2]].map(([label, val, set]) => (
          <label key={label as string} className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-700">{label as string}</span>
            <input
              type="password"
              autoComplete="new-password"
              required
              value={val as string}
              onChange={(e) => (set as (v: string) => void)(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-100"
            />
          </label>
        ))}
        <button
          type="submit"
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 focus:outline-none focus:ring-4 focus:ring-brand-200 disabled:opacity-60"
        >
          {busy ? <Spinner className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
          Update password
        </button>
      </form>
    </div>
  )
}
