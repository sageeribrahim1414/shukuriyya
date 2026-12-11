import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/useAuth'
import type { SiteInfo } from '../auth/authContext'
import { SiteContext, type SiteValue } from './siteContext'

const num = (n: number | string | null | undefined, d = 2) => Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })

/** The site settings (currency, rounding, tax on/off) for every screen to use. They arrive with the profile at start-up. */
export function SiteProvider({ children }: { children: ReactNode }) {
  const { siteInfo } = useAuth()
  const [fetched, setFetched] = useState<SiteInfo | null>(null)

  // Only the offline preview (sample data) has no start-up bundle, so it asks for the settings itself.
  useEffect(() => {
    if (siteInfo) return
    let alive = true
    ;(async () => {
      const { data: site } = await supabase.from('db_sitesettings').select('site_name, currency_id, currency_placement, round_off, disable_tax, change_return').order('id').limit(1).maybeSingle()
      const cur = site?.currency_id ? await supabase.from('db_currency').select('currency').eq('id', site.currency_id).maybeSingle() : null
      if (alive) setFetched({ site_name: site?.site_name ?? '', currency: cur?.data?.currency ?? '', placement: site?.currency_placement ?? 'Left', round_off: site?.round_off ?? 0, disable_tax: site?.disable_tax ?? 0, change_return: site?.change_return ?? 1, sms_enabled: 0 })
    })()
    return () => { alive = false }
  }, [siteInfo])

  const s = siteInfo ?? fetched
  const value = useMemo<SiteValue>(() => {
    const sym = s?.currency ?? ''
    const left = s?.placement !== 'Right'
    return {
      ready: s !== null, siteName: s?.site_name ?? '', symbol: sym, symbolLeft: left, roundOff: s?.round_off === 1, taxDisabled: s?.disable_tax === 1, changeReturn: s?.change_return !== 0,
      money: (n) => (n == null || n === '' ? '—' : left ? `${sym} ${num(n)}`.trim() : `${num(n)} ${sym}`.trim()),
    }
  }, [s])
  return <SiteContext.Provider value={value}>{children}</SiteContext.Provider>
}
