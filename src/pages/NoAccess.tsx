import { ShieldAlert } from 'lucide-react'
import { Link } from 'react-router-dom'

export default function NoAccess() {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-[var(--radius-card)] bg-white p-8 text-center shadow-card">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
        <ShieldAlert className="h-6 w-6" />
      </div>
      <h1 className="text-lg font-semibold text-slate-900">You don't have enough permission</h1>
      <p className="mt-2 text-sm text-slate-500">Your role doesn't include this page. Ask a Super Admin to update your role if you need it.</p>
      <Link to="/home" className="mt-6 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
        Back to start
      </Link>
    </div>
  )
}
