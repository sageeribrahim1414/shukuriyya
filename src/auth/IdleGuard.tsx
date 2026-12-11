import { useCallback, useEffect, useRef, useState } from 'react'
import { LogOut, TimerReset } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Button } from '../components/ui'

/** Signs the person out after 3 minutes with no activity, with a 30-second warning first. */
export const IDLE_KEY = 'shukuriyya-last-activity'
export const IDLE_NOTICE_KEY = 'shukuriyya-idle-notice'
const IDLE_MS = 3 * 60_000
const WARN_MS = 30_000

// In development, ?idleMs=12000 shortens the timer so it can be tried quickly. Production always uses 3 minutes.
function timing() {
  const o = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('idleMs')) : 0
  const idle = o > 0 ? o : IDLE_MS
  return { idle, warn: o > 0 ? Math.min(WARN_MS, Math.floor(o / 2)) : WARN_MS }
}

/** Marks "the person is here now" (also shared with other open tabs of the app through browser storage). */
export function markActive() {
  try { localStorage.setItem(IDLE_KEY, String(Date.now())) } catch { /* storage blocked: the in-memory clock below still works */ }
}

export default function IdleGuard() {
  const { idle, warn } = timing()
  const [left, setLeft] = useState<number | null>(null)
  const warned = useRef(false)
  const last = useRef(Date.now())
  const out = useRef(false)

  const read = useCallback(() => {
    try { const v = Number(localStorage.getItem(IDLE_KEY)); if (v > 0) return v } catch { /* use the in-memory value */ }
    return last.current
  }, [])

  const signOutNow = useCallback(async (automatic: boolean) => {
    if (out.current) return
    out.current = true
    if (automatic) { try { sessionStorage.setItem(IDLE_NOTICE_KEY, '1') } catch { /* the sign-in page just will not show the note */ } }
    // write the audit line, but never let it hold the sign-out up
    await Promise.race([supabase.rpc('audit_event', automatic ? { p_action: 'logout', p_note: 'inactive' } : { p_action: 'logout' }).then(() => undefined, () => undefined), new Promise((r) => setTimeout(r, 1500))])
    await supabase.auth.signOut({ scope: 'local' })
  }, [])

  const stay = useCallback(() => { warned.current = false; last.current = Date.now(); markActive(); setLeft(null) }, [])

  useEffect(() => {
    if (window.self !== window.top) return // the hidden printing frame has no say
    // Someone returning after a long absence (closed the browser, left the computer) is signed out straight away.
    const stored = (() => { try { return Number(localStorage.getItem(IDLE_KEY)) } catch { return 0 } })()
    if (stored > 0 && Date.now() - stored >= idle) { void signOutNow(true); return }
    if (!(stored > 0)) markActive()

    let lastWrite = 0
    const onActivity = () => {
      if (warned.current) return                       // once the warning is up, only its button counts
      const now = Date.now()
      last.current = now
      if (now - lastWrite > 1000) { lastWrite = now; markActive() }
    }
    const events: (keyof WindowEventMap)[] = ['mousemove', 'mousedown', 'keydown', 'wheel', 'scroll', 'touchstart', 'click']
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true, capture: true }))

    const tick = () => {
      const quiet = Date.now() - read()
      if (quiet >= idle) { void signOutNow(true); return }
      if (quiet >= idle - warn) { warned.current = true; setLeft(Math.max(1, Math.ceil((idle - quiet) / 1000))) }
      else if (warned.current) { warned.current = false; setLeft(null) }   // activity in another open tab cancelled it
    }
    const timer = setInterval(tick, 1000)
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      events.forEach((e) => window.removeEventListener(e, onActivity, { capture: true }))
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(timer)
    }
  }, [idle, warn, read, signOutNow])

  if (left === null) return null
  const pct = Math.max(0, Math.min(100, (left / (warn / 1000)) * 100))
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
      <div role="alertdialog" aria-modal="true" aria-labelledby="idle-title" aria-describedby="idle-desc" className="w-full max-w-sm rounded-3xl bg-white p-7 text-center shadow-pop">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600"><TimerReset className="h-7 w-7" /></span>
        <h2 id="idle-title" className="mt-4 text-lg font-bold text-slate-900">Are you still there?</h2>
        <p id="idle-desc" className="mt-1.5 text-sm text-slate-500">You have not done anything for a while. To keep your records safe you will be signed out in</p>
        <p className="mt-3 text-4xl font-bold tabular-nums text-slate-900" aria-live="polite">{left}<span className="ml-1 text-base font-medium text-slate-500">s</span></p>
        <div className="mx-auto mt-3 h-1.5 w-40 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-amber-500 transition-all duration-1000 ease-linear" style={{ width: `${pct}%` }} /></div>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row-reverse">
          <Button className="flex-1" onClick={stay} autoFocus>Stay signed in</Button>
          <Button className="flex-1" variant="secondary" onClick={() => void signOutNow(false)}><LogOut className="h-4 w-4" /> Sign out now</Button>
        </div>
      </div>
    </div>
  )
}
