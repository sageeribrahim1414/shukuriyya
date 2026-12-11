import { lazy, Suspense } from 'react'
import { Navigate } from 'react-router-dom'
import { BrandMark, Spinner } from '../components/Brand'
import { hasStaffSession, usePublicInfo } from './publicInfo'

const Landing = lazy(() => import('./Landing'))

const Splash = () => (
  <div className="flex h-full flex-col items-center justify-center gap-4 bg-white text-brand-600">
    <BrandMark className="h-14 w-14" />
    <Spinner className="h-5 w-5" />
  </div>
)

/** The front door of the website ("/"). The landing page if it is switched on, otherwise straight to the staff sign-in. */
export default function Entry() {
  const { info, settled } = usePublicInfo()
  const signedIn = hasStaffSession()

  if (!info && !settled) return <Splash />
  const on = info ? info.landing_enabled : true       // if the answer cannot be had, show the landing page rather than a dead end
  if (!on) return <Navigate to={signedIn ? '/home' : '/login'} replace />
  return <Suspense fallback={<Splash />}><Landing info={info} signedIn={signedIn} /></Suspense>
}
