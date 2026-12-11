import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import Entry from './landing/Entry'

// Two separate programs share one address. The public landing page is tiny and loads on its own; everything for staff
// (sign-in, the inventory system, the database connection) is downloaded only when someone goes there.
const StaffApp = lazy(() => import('./StaffApp'))

export default function App() {
  return (
    <Routes>
      {/* "/" is the public front door: the landing page, or straight to the sign-in page when the landing page is switched off */}
      <Route path="/" element={<Entry />} />
      <Route path="*" element={<Suspense fallback={<div className="flex h-full items-center justify-center bg-white"><span className="h-6 w-6 animate-spin rounded-full border-[3px] border-brand-200 border-t-brand-600" /></div>}><StaffApp /></Suspense>} />
    </Routes>
  )
}
