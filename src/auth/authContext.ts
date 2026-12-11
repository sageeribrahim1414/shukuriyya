import { createContext } from 'react'
import type { Session } from '@supabase/supabase-js'

/** The signed-in person's staff profile, as returned by the database function my_profile(). */
export interface Profile {
  id: number
  username: string
  email: string | null
  firstname: string | null
  lastname: string | null
  role_id: number | null
  role_name: string | null
  is_super: boolean
  /** An administrator gave this person a temporary password: they must choose their own before using the app. */
  must_change_password?: boolean
  permissions: string[]
}

/** Site settings that every screen needs (currency, rounding, tax on/off...), delivered together with the profile. */
export interface SiteInfo {
  site_name: string | null; currency: string | null; placement: string | null
  round_off: number | null; disable_tax: number | null; change_return: number | null; sms_enabled: number | null
}

export type AuthStatus =
  | 'loading' //   checking for an existing session
  | 'signed-out' // no session
  | 'no-profile' // signed in, but the login is not linked to an active staff profile
  | 'ready' //     signed in with a profile
  | 'recovery' //  arrived from a password-reset email link

export interface AuthValue {
  status: AuthStatus
  session: Session | null
  profile: Profile | null
  siteInfo: SiteInfo | null
  /** True when the person may do this (Super Admin may do everything). */
  can: (...keys: string[]) => boolean
  signIn: (email: string, password: string) => Promise<string | null>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}

export const AuthContext = createContext<AuthValue | null>(null)
