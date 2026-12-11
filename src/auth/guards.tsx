import { Navigate, Outlet, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { FullScreenLoader } from '../components/Brand'
import NoProfile from '../pages/NoProfile'
import NoAccess from '../pages/NoAccess'
import { SiteProvider } from '../site/SiteProvider'
import ForcedPassword from '../pages/ForcedPassword'
import IdleGuard from './IdleGuard'
import { useAuth } from './useAuth'

/** Everything inside requires a signed-in staff member. */
export function RequireAuth() {
  const { status, profile } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <FullScreenLoader />
  if (status === 'signed-out') return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (status === 'recovery') return <Navigate to="/reset-password" replace />
  if (status === 'no-profile') return <><IdleGuard /><NoProfile /></>
  if (profile?.must_change_password) return <><IdleGuard /><ForcedPassword /></>
  return <><IdleGuard /><SiteProvider><Outlet /></SiteProvider></>
}

/** Shows the page only if the person holds one of the permission keys (empty list = everyone). */
export function RequirePerm({ perms, children }: { perms: string[]; children: ReactNode }) {
  const { can } = useAuth()
  return can(...perms) ? <>{children}</> : <NoAccess />
}
