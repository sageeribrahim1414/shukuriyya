import { useState, type FormEvent, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Eye, EyeOff, History, Info, Lock, Mail, PackageCheck, ShieldCheck, TimerReset } from 'lucide-react'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { BrandMark, FullScreenLoader, Spinner } from '../components/Brand'
import ThemeToggle from '../theme/ThemeToggle'
import { IDLE_NOTICE_KEY } from '../auth/IdleGuard'
import { useBrand } from '../landing/publicInfo'

type Mode = 'signin' | 'forgot'

const field = 'w-full rounded-xl border border-slate-200 bg-white py-3 pl-11 pr-3 text-sm text-slate-900 shadow-[0_1px_2px_rgb(15_23_42/0.04)] outline-none transition placeholder:text-slate-400 focus:border-brand-400 focus:ring-4 focus:ring-brand-100'

export default function Login() {
  const { status, signIn } = useAuth()
  const { name: company } = useBrand()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from

  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // set by the inactivity sign-out, shown once
  const [idleOut] = useState(() => { try { const v = sessionStorage.getItem(IDLE_NOTICE_KEY) === '1'; sessionStorage.removeItem(IDLE_NOTICE_KEY); return v } catch { return false } })

  if (status === 'loading') return <FullScreenLoader />
  if (status === 'ready' || status === 'no-profile') return <Navigate to={from && from !== '/login' && from !== '/' ? from : '/home'} replace />
  if (status === 'recovery') return <Navigate to="/reset-password" replace />

  async function onSignIn(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const err = await signIn(email, password)
    if (err) setError(err)
    setBusy(false)
  }

  async function onForgot(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    // The same message is shown whether or not the email exists, so accounts can't be probed.
    await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` })
    setNotice('If that email belongs to a staff account, a password reset link is on its way. Check your inbox.')
    setBusy(false)
  }

  const goForgot = () => { setMode('forgot'); setError(null); setNotice(null) }

  return (
    <div className="grid min-h-full bg-white lg:grid-cols-[1fr_1fr]">
      {/* ---------- brand panel (large screens) ---------- */}
      <aside className="relative hidden overflow-hidden bg-ink-900 text-white lg:flex lg:flex-col lg:items-center lg:justify-between lg:px-12 lg:py-10">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,rgb(26_148_134/0.42),transparent_70%),radial-gradient(50%_40%_at_50%_100%,rgb(251_191_36/0.16),transparent_70%)]" />
        {/* a drawing-board grid, fading towards the bottom, with a hazard stripe along the foot of the panel */}
        <div className="pointer-events-none absolute inset-0 opacity-[0.09] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:44px_44px] [mask-image:linear-gradient(180deg,#000,transparent_85%)]" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-[repeating-linear-gradient(135deg,#fbbf24_0_18px,transparent_18px_36px)] opacity-90" />

        <div />
        <div className="relative flex w-full max-w-lg flex-col items-center text-center">
          <div className="rounded-[2.2rem] bg-white/10 p-2.5 shadow-[0_24px_60px_-12px_rgb(0_0_0/0.55)] ring-1 ring-amber-300/30">
            <BrandMark large className="h-60 w-60 !rounded-[1.7rem] xl:h-72 xl:w-72" />
          </div>
          <h2 className="mt-10 text-4xl font-semibold leading-[1.15] tracking-tight">
            Stock, sales and money,
            <span className="block bg-gradient-to-r from-amber-200 to-brand-200 bg-clip-text text-transparent">managed end to end.</span>
          </h2>
          <ul className="mt-9 grid w-full grid-cols-3 gap-3 text-xs text-white/85">
            <Chip icon={<ShieldCheck className="h-5 w-5 text-amber-300" />}>Private, role-based access</Chip>
            <Chip icon={<PackageCheck className="h-5 w-5 text-amber-300" />}>Live stock and sales</Chip>
            <Chip icon={<History className="h-5 w-5 text-amber-300" />}>Every action recorded</Chip>
          </ul>
        </div>
        <div className="relative flex w-full items-center justify-between text-xs text-white/55">
          <span>© {new Date().getFullYear()} {company}</span>
          <span>Inventory and sales platform</span>
        </div>
      </aside>

      {/* ---------- form ---------- */}
      <main className="relative flex min-h-full flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <div className="hidden items-center gap-2.5 lg:flex lg:invisible">
            <BrandMark className="h-9 w-9" />
            <span className="text-sm font-semibold tracking-tight text-slate-900">{company}</span>
          </div>
          <div className="ml-auto flex items-center gap-3">
            {mode === 'signin' && (
              <p className="text-xs text-slate-500 sm:text-sm">
                Need help? <button type="button" onClick={goForgot} className="font-medium text-brand-600 hover:text-brand-700">Reset access</button>
              </p>
            )}
            <ThemeToggle />
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center py-6 sm:py-10">
          <div className="rise w-full max-w-[26rem]">
            {/* phones and tablets have no brand panel, so the logo leads the page instead */}
            <div className="mb-7 flex flex-col items-center text-center lg:hidden">
              <div className="rounded-[1.7rem] bg-ink-900 p-1.5 shadow-[0_18px_40px_-14px_rgb(10_35_33/0.6)] ring-1 ring-black/10">
                <BrandMark large className="h-32 w-32 !rounded-[1.25rem] sm:h-36 sm:w-36" />
              </div>
              <p className="mt-4 text-lg font-bold tracking-tight text-slate-900">{company}</p>
              <p className="text-xs text-slate-500">Inventory and sales platform</p>
            </div>
            {mode === 'signin' ? (
              <form onSubmit={onSignIn} className="space-y-5" noValidate>
                <div className="text-center lg:text-left">
                  <p className="flex items-center justify-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-brand-600 lg:justify-start"><Lock className="h-3.5 w-3.5" /> Secure sign in</p>
                  <h1 className="mt-3 text-[1.75rem] font-bold tracking-tight text-slate-900">Welcome back</h1>
                  <p className="mt-1.5 text-sm text-slate-500">Sign in to your {company} workspace to continue.</p>
                </div>

                {idleOut && !error && <p role="status" className="flex gap-2.5 rounded-xl border border-amber-100 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800"><TimerReset className="mt-0.5 h-4 w-4 shrink-0" /> You were signed out after 3 minutes without activity, to keep your records safe. Please sign in again.</p>}
                {error && <p role="alert" className="rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p>}

                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-800">Email address</span>
                  <span className="relative block">
                    <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-[1.1rem] w-[1.1rem] -translate-y-1/2 text-slate-400" />
                    <input type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className={field} placeholder="you@company.com" />
                  </span>
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-800">Password</span>
                  <span className="relative block">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-[1.1rem] w-[1.1rem] -translate-y-1/2 text-slate-400" />
                    <input type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={`${field} !pr-11`} placeholder="Enter your password" />
                    <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-600" aria-label={show ? 'Hide password' : 'Show password'}>
                      {show ? <EyeOff className="h-[1.1rem] w-[1.1rem]" /> : <Eye className="h-[1.1rem] w-[1.1rem]" />}
                    </button>
                  </span>
                </label>

                <div className="-mt-1 text-right">
                  <button type="button" onClick={goForgot} className="text-sm font-medium text-brand-600 hover:text-brand-700">Forgot password?</button>
                </div>

                <button
                  type="submit"
                  disabled={busy || !email || !password}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-3 text-sm font-semibold text-white shadow-brand transition hover:bg-brand-700 focus:outline-none focus:ring-4 focus:ring-brand-200 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none"
                >
                  {busy ? <Spinner className="h-4 w-4" /> : null}
                  {busy ? 'Signing in…' : <>Sign in <ArrowRight className="h-4 w-4" /></>}
                </button>

                <div className="flex items-center gap-3 text-xs text-slate-400"><span className="h-px flex-1 bg-slate-200" />New to {company}?<span className="h-px flex-1 bg-slate-200" /></div>

                <p className="flex gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5 text-[0.8rem] leading-relaxed text-slate-500">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                  Accounts are created by your administrator. Ask them to set up your login and tell you which role you have.
                </p>
              </form>
            ) : (
              <form onSubmit={onForgot} className="space-y-5">
                <div className="text-center lg:text-left">
                  <p className="flex items-center justify-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-brand-600 lg:justify-start"><Lock className="h-3.5 w-3.5" /> Reset access</p>
                  <h1 className="mt-3 text-[1.75rem] font-bold tracking-tight text-slate-900">Reset your password</h1>
                  <p className="mt-1.5 text-sm text-slate-500">Enter your email and we'll send you a link to choose a new password.</p>
                </div>

                {notice ? (
                  <p role="status" className="rounded-xl border border-emerald-100 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">{notice}</p>
                ) : (
                  <>
                    <label className="block">
                      <span className="mb-1.5 block text-sm font-semibold text-slate-800">Email address</span>
                      <span className="relative block">
                        <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-[1.1rem] w-[1.1rem] -translate-y-1/2 text-slate-400" />
                        <input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className={field} placeholder="you@company.com" />
                      </span>
                    </label>
                    <button
                      type="submit"
                      disabled={busy || !email}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-3 text-sm font-semibold text-white shadow-brand transition hover:bg-brand-700 focus:outline-none focus:ring-4 focus:ring-brand-200 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none"
                    >
                      {busy && <Spinner className="h-4 w-4" />}
                      Send reset link
                    </button>
                  </>
                )}

                <button type="button" onClick={() => { setMode('signin'); setNotice(null) }} className="mx-auto flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
                  <ArrowLeft className="h-4 w-4" /> Back to sign in
                </button>
              </form>
            )}
          </div>
        </div>

        <ul className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-slate-400">
          <li className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5 text-brand-500" /> Encrypted sessions</li>
          <li className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-brand-500" /> Role-based access</li>
          <li className="flex items-center gap-1.5"><History className="h-3.5 w-3.5 text-brand-500" /> Activity recorded</li>
        </ul>
      </main>
    </div>
  )
}

function Chip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex flex-col items-center gap-2.5 rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-4 text-center leading-snug backdrop-blur-sm">
      {icon}
      {children}
    </li>
  )
}
