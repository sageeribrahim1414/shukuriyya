import { UserX } from 'lucide-react'
import { useAuth } from '../auth/useAuth'

/** Signed in to Supabase, but the login isn't linked to an active staff profile. */
export default function NoProfile() {
  const { session, signOut } = useAuth()
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-[var(--radius-card)] bg-white p-8 text-center shadow-card">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
          <UserX className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold text-slate-900">This login isn't set up for staff access</h1>
        <p className="mt-2 text-sm text-slate-500">
          You're signed in as <span className="font-medium text-slate-700">{session?.user.email}</span>, but there's no active staff profile with
          this email. Ask a Super Admin to add you.
        </p>
        <button onClick={() => signOut()} className="mt-6 rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
          Sign out
        </button>
      </div>
    </div>
  )
}
