import { useEffect, useState } from 'react'

// The landing page deliberately does NOT load the database library: one small request answers everything it needs.
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY_ = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** What a visitor who is not signed in may know: whether the landing page is on, and the shop's public contact details. */
export interface PublicInfo {
  landing_enabled: boolean
  company_name: string | null; phone: string | null; phone2: string | null; email: string | null
  address: string | null; city: string | null; state: string | null; country: string | null
}

export const LANDING_CACHE_KEY = 'shukuriyya-public-info'

// Shown until the shop's own details arrive (and if they never do), so the page is never empty.
export const FALLBACK: PublicInfo = {
  landing_enabled: true, company_name: 'Shukuriyya', phone: null, phone2: null, email: null,
  address: null, city: null, state: null, country: 'Nigeria',
}

// Only an "on" answer is trusted from memory (it paints the page instantly and is corrected a moment later if it changed).
// An "off" answer is always re-checked first, so switching the page back on is seen straight away, never one visit late.
const read = (): PublicInfo | null => {
  try {
    const v = localStorage.getItem(LANDING_CACHE_KEY)
    const info = v ? ({ ...FALLBACK, ...JSON.parse(v) } as PublicInfo) : null
    return info && info.landing_enabled !== false ? info : null
  } catch { return null }
}

/** Remembers the last answer, so the next visit paints instantly and the answer is refreshed in the background. */
export function usePublicInfo() {
  const [info, setInfo] = useState<PublicInfo | null>(read)
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    let alive = true
    const ask = URL_ && KEY_
      ? fetch(`${URL_}/rest/v1/rpc/public_site_info`, { method: 'POST', headers: { apikey: KEY_, Authorization: `Bearer ${KEY_}`, 'Content-Type': 'application/json' }, body: '{}' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      : Promise.resolve(null)
    ask.then((data) => {
      if (data && typeof data === 'object') {
        const merged = { ...FALLBACK, ...Object.fromEntries(Object.entries(data as object).filter(([, v]) => v !== null && v !== '')) } as PublicInfo
        merged.landing_enabled = (data as PublicInfo).landing_enabled !== false
        try { localStorage.setItem(LANDING_CACHE_KEY, JSON.stringify(merged)) } catch { /* private window */ }
        if (alive) setInfo(merged)
      }
      if (alive) setSettled(true)
    })
    return () => { alive = false }
  }, [])
  return { info, settled }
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
