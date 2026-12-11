import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'

// A screen that has been open for days keeps running the version it loaded. This looks at the published page now and then
// (and whenever the person comes back to the tab); if a newer version exists it offers a one-tap refresh, so nobody keeps
// working on an old copy. Nothing is reloaded behind someone's back while they are typing.
const MAIN = /assets\/index-[A-Za-z0-9_-]+\.js/

function runningVersion(): string | null {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')
  return s?.src.match(MAIN)?.[0] ?? null
}

async function publishedVersion(): Promise<string | null> {
  try {
    const r = await fetch(`/?v=${Date.now()}`, { cache: 'no-store', headers: { accept: 'text/html' } })
    return r.ok ? (await r.text()).match(MAIN)?.[0] ?? null : null
  } catch { return null }   // offline or a hiccup: try again later
}

export default function UpdateNotice() {
  const [newer, setNewer] = useState(false)

  useEffect(() => {
    const mine = runningVersion()
    if (!mine) return                      // development server: nothing to compare
    let alive = true
    const check = async () => {
      const now = await publishedVersion()
      if (alive && now && now !== mine) setNewer(true)
    }
    const every = setInterval(check, 10 * 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', onVisible)
    const first = setTimeout(check, 20_000)
    return () => { alive = false; clearInterval(every); clearTimeout(first); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  if (!newer) return null
  return (
    <div role="status" className="no-print fixed inset-x-3 bottom-4 z-[60] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-pop sm:bottom-6">
      <RefreshCw className="h-4 w-4 shrink-0 text-sky-300" />
      <span className="flex-1">A new version of the system is ready.</span>
      <button onClick={() => location.reload()} className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100">Refresh now</button>
      <button onClick={() => setNewer(false)} className="text-xs text-slate-300 hover:text-white" aria-label="Remind me later">Later</button>
    </div>
  )
}
