import { useEffect, useSyncExternalStore } from 'react'

// The landing page and the sign-in page deliberately do NOT load the database library: one small request answers everything
// they need (the company name, logo and public contact details). The answer is remembered on this device, so every later
// visit paints at once and is corrected a moment later if anything changed.
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY_ = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** What a visitor who is not signed in may know: whether the landing page is on, and the shop's public details. */
export interface PublicInfo {
  landing_enabled: boolean
  company_name: string | null; phone: string | null; phone2: string | null; email: string | null
  address: string | null; city: string | null; state: string | null; country: string | null
  logo: string | null
}

export const LANDING_CACHE_KEY = 'shukuriyya-public-info'

// Shown until the shop's own details arrive (and if they never do), so the page is never empty.
export const FALLBACK: PublicInfo = {
  landing_enabled: true, company_name: 'Shukuriyya', phone: null, phone2: null, email: null,
  address: null, city: null, state: null, country: 'Nigeria', logo: null,
}

const readCache = (): PublicInfo | null => {
  try {
    const v = localStorage.getItem(LANDING_CACHE_KEY)
    return v ? ({ ...FALLBACK, ...JSON.parse(v) } as PublicInfo) : null
  } catch { return null }
}

// ---- one shared copy of the answer for the whole page ------------------------------------------------------------------
interface Snap { info: PublicInfo | null; settled: boolean }
let snap: Snap = { info: readCache(), settled: false }
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const getSnap = () => snap
const set = (next: Snap) => { snap = next; listeners.forEach((l) => l()) }
let inflight: Promise<void> | null = null

/** Puts the company logo in the browser tab and on a phone's home screen; with no logo the placeholder files from index.html are used. */
function applyTabIcon(logo: string | null) {
  if (typeof document === 'undefined') return
  for (const rel of ['icon', 'apple-touch-icon']) {
    const el = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)
    if (!el) continue
    if (el.dataset.defHref === undefined) { el.dataset.defHref = el.getAttribute('href') ?? ''; el.dataset.defType = el.getAttribute('type') ?? '' }
    if (logo) { el.removeAttribute('type'); el.setAttribute('href', logo) }
    else { el.setAttribute('href', el.dataset.defHref); if (el.dataset.defType) el.setAttribute('type', el.dataset.defType) }
  }
}
applyTabIcon(snap.info?.logo ?? null)

/** Asks the database once per page load (or again when `force` is set, for example right after the profile is saved). */
export function loadPublicInfo(force = false): Promise<void> {
  if (inflight && !force) return inflight
  const ask = URL_ && KEY_
    ? fetch(`${URL_}/rest/v1/rpc/public_site_info`, { method: 'POST', headers: { apikey: KEY_, Authorization: `Bearer ${KEY_}`, 'Content-Type': 'application/json' }, body: '{}' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    : Promise.resolve(null)
  inflight = ask.then((data) => {
    if (data && typeof data === 'object') {
      const merged = { ...FALLBACK, ...Object.fromEntries(Object.entries(data as object).filter(([, v]) => v !== null && v !== '')) } as PublicInfo
      merged.landing_enabled = (data as PublicInfo).landing_enabled !== false
      merged.logo = (data as PublicInfo).logo || null      // a removed logo must clear, not linger from an older answer
      try { localStorage.setItem(LANDING_CACHE_KEY, JSON.stringify(merged)) } catch { /* private window */ }
      applyTabIcon(merged.logo)
      set({ info: merged, settled: true })
    } else {
      set({ info: snap.info, settled: true })
    }
  })
  return inflight
}

/** For the landing page's front door. An old "off" answer is never trusted from memory (switching the page back on is seen at once). */
export function usePublicInfo() {
  const s = useSyncExternalStore(subscribe, getSnap)
  useEffect(() => { void loadPublicInfo() }, [])
  const info = s.settled ? s.info : s.info && s.info.landing_enabled !== false ? s.info : null
  return { info, settled: s.settled }
}

/** "SHUKURIYYA" -> "Shukuriyya" (a name typed in capitals is shown in normal case; a mixed-case name is left exactly as typed). */
export const niceName = (n: string | null | undefined) => {
  const t = (n ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return FALLBACK.company_name as string
  return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s(-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase()) : t
}

/** The company name and logo as set under Settings > Company Profile, wherever the system shows its own identity. */
export function useBrand() {
  const s = useSyncExternalStore(subscribe, getSnap)
  useEffect(() => { void loadPublicInfo() }, [])
  return { name: niceName(s.info?.company_name), logo: s.info?.logo ?? null, ready: s.info !== null || s.settled }
}

/** 08012345678 -> +2348012345678 (for tel: and WhatsApp links), and a spaced form for reading. */
export const intl = (n: string | null | undefined) => (n ?? '').replace(/\D/g, '').replace(/^0/, '234')
export const spaced = (n: string | null | undefined) => {
  const d = (n ?? '').replace(/\D/g, '')
  return /^0\d{10}$/.test(d) ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : (n ?? '')
}

/** True when this browser still holds a staff sign-in (so the page can offer "Open the system" instead of "Staff login"). */
export function hasStaffSession() {
  try {
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) ?? ''; if (/^sb-.+-auth-token$/.test(k) && localStorage.getItem(k)) return true }
  } catch { /* storage blocked */ }
  return false
}
