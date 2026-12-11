import { Suspense, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import { prefetchLikelyPages } from '../pages/prefetch'
import { Spinner } from '../components/Brand'
import UpdateNotice from '../components/UpdateNotice'

export default function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname } = useLocation()

  // quietly fetch the screens people open next, once the first one is on screen
  useEffect(() => { prefetchLikelyPages() }, [])

  // Close the phone drawer after navigating, and start each page at the top.
  useEffect(() => {
    setMenuOpen(false)
    window.scrollTo(0, 0)
  }, [pathname])

  return (
    <div className="min-h-full">
      <UpdateNotice />
      <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} />
      <div className="flex min-h-full flex-col lg:pl-64 print:pl-0">
        <Topbar onMenu={() => setMenuOpen(true)} />
        <main className="flex-1 p-4 sm:p-6 lg:p-8 print:p-0">
          <div key={pathname} className="rise">
            <Suspense fallback={<div className="flex justify-center py-24 text-brand-500"><Spinner className="h-7 w-7" /></div>}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  )
}
