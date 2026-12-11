import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { markActive } from './IdleGuard'
import { AuthContext, type AuthStatus, type AuthValue, type Profile, type SiteInfo } from './authContext'

// Development-only visual preview (open the dev server with ?mock). Removed from production builds.
const MOCK: Profile | null =
  import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('mock')
    ? { id: 0, username: 'Admin', email: 'preview@example.com', firstname: null, lastname: null, role_id: 6, role_name: 'Super Admin', is_super: true, permissions: [] }
    : null

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(MOCK)
  const [status, setStatus] = useState<AuthStatus>(MOCK ? 'ready' : 'loading')
  const [siteInfo, setSiteInfo] = useState<SiteInfo | null>(null)
  const userId = session?.user.id

  // Keep the session in sync. (Only plain state updates happen inside this callback.)
  useEffect(() => {
    if (MOCK) return
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      if (!data.session) setStatus('signed-out')
    })
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next)
      if (event === 'PASSWORD_RECOVERY') setStatus('recovery')
      else if (!next) {
        setProfile(null)
        setStatus('signed-out')
      }
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const loadProfile = useCallback(async () => {
    // app_start does, in ONE trip: link this login to the staff profile with the same verified email (first time only),
    // return the profile (or null if the login is not a staff member) and the site settings every screen needs.
    const { data, error } = await supabase.rpc('app_start')
    const d = data as { profile: Profile | null; site: SiteInfo | null } | null
    if (error || !d?.profile) {
      setProfile(null)
      setSiteInfo(null)
      setStatus((s) => (s === 'recovery' ? s : 'no-profile'))
      return
    }
    setSiteInfo(d.site)
    setProfile(d.profile)
    setStatus((s) => (s === 'recovery' ? s : 'ready'))
  }, [])

  useEffect(() => {
    if (MOCK || !userId) return
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    loadProfile()
  }, [userId, loadProfile])

  const can = useCallback(
    (...keys: string[]) => {
      if (!profile) return false
      if (profile.is_super) return true
      if (keys.length === 0) return true
      return keys.some((k) => profile.permissions.includes(k))
    },
    [profile],
  )

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (!error) {
      markActive() // a fresh sign-in starts the inactivity clock again
      // Record the sign-in in the audit trail (best effort: signing in never waits on, or fails because of, the log).
      void supabase.rpc('audit_event', { p_action: 'login' }).then(() => undefined, () => undefined)
      return null
    }
    // Same message for wrong email and wrong password, so the form never reveals which accounts exist.
    return error.message.toLowerCase().includes('invalid login') ? 'Incorrect email or password.' : error.message
  }, [])

  const signOut = useCallback(async () => {
    if (MOCK) return
    await Promise.race([supabase.rpc('audit_event', { p_action: 'logout' }).then(() => undefined, () => undefined), new Promise((r) => setTimeout(r, 1500))])
    await supabase.auth.signOut()
  }, [])

  const value = useMemo<AuthValue>(
    () => ({ status, session, profile, siteInfo, can, signIn, signOut, refreshProfile: loadProfile }),
    [status, session, profile, siteInfo, can, signIn, signOut, loadProfile],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
