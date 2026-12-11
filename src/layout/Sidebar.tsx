import { useMemo, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { ChevronDown, X } from 'lucide-react'
import { MENU, type MenuItem, type MenuLeaf } from '../config/menu'
import { useAuth } from '../auth/useAuth'
import { BrandMark } from '../components/Brand'
import { useBrand } from '../landing/publicInfo'

const linkBase = 'relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.8125rem] font-medium transition-colors'
const linkIdle = 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
const linkActive = 'bg-brand-600 text-white shadow-brand before:absolute before:-left-2 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-full before:bg-amber-400'

function Group({ item, leaves, onNavigate }: { item: MenuItem; leaves: MenuLeaf[]; onNavigate: () => void }) {
  const { pathname } = useLocation()
  const contains = leaves.some((l) => pathname === l.to || pathname.startsWith(l.to + '/'))
  const [openByUser, setOpen] = useState<boolean | null>(null)
  const open = openByUser ?? contains
  const Icon = item.icon

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={`${linkBase} w-full ${contains ? 'bg-brand-50 text-brand-700' : linkIdle}`}
      >
        <Icon className={`h-[1.125rem] w-[1.125rem] shrink-0 ${contains ? 'text-brand-600' : 'text-slate-400'}`} />
        <span className="flex-1 text-left">{item.label}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="ml-[1.45rem] mt-1 space-y-0.5 border-l border-slate-200 pl-3">
          {leaves.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end
              onClick={onNavigate}
              className={({ isActive }) => `block rounded-lg px-3 py-1.5 text-[0.8125rem] transition-colors ${isActive ? 'bg-brand-600/10 font-semibold text-brand-700' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'}`}
            >
              {l.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { can, profile } = useAuth()
  const { name: company } = useBrand()

  // Show only what this person's role allows (same rule as the original sidebar).
  const items = useMemo(
    () =>
      MENU.flatMap((m) => {
        if (m.children) {
          const leaves = m.children.filter((c) => can(...c.perms))
          return leaves.length ? [{ item: m, leaves }] : []
        }
        return can(...(m.perms ?? [])) ? [{ item: m, leaves: [] as MenuLeaf[] }] : []
      }),
    [can],
  )
  const name = [profile?.firstname, profile?.lastname].filter(Boolean).join(' ') || profile?.username || ''

  return (
    <>
      {/* Mobile backdrop */}
      <div onClick={onClose} className={`fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] transition-opacity lg:hidden ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`} aria-hidden="true" />

      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200/80 bg-white sidebar-surface transition-transform duration-200 lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}
        aria-label="Main navigation"
      >
        <div className="flex shrink-0 items-center justify-between px-5 pb-3 pt-5">
          <div className="flex items-center gap-3">
            <BrandMark className="h-10 w-10" />
            <div className="leading-tight">
              <p className="text-[1.05rem] font-bold tracking-tight text-brand-700">{company}</p>
              <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-amber-600">Inventory</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 lg:hidden" aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>

        {name && (
          <div className="mx-4 mb-2 flex items-center gap-3 rounded-xl border border-slate-200/80 bg-brand-50/60 px-3 py-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700">{name.charAt(0).toUpperCase()}</span>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[0.8125rem] font-semibold text-slate-800">{name}</p>
              <p className="truncate text-xs text-slate-500">{profile?.role_name ?? 'No role'}</p>
            </div>
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 ring-4 ring-emerald-500/15" title="Signed in" />
          </div>
        )}

        <nav className="scroll-thin flex-1 space-y-1 overflow-y-auto px-4 py-3">
          {items.map(({ item, leaves }) =>
            item.children ? (
              <Group key={item.label} item={item} leaves={leaves} onNavigate={onClose} />
            ) : (
              <NavLink key={item.label} to={item.to!} onClick={onClose} className={({ isActive }) => `${linkBase} ${isActive ? linkActive : linkIdle}`}>
                {({ isActive }) => (
                  <>
                    <item.icon className={`h-[1.125rem] w-[1.125rem] shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                    {item.label}
                  </>
                )}
              </NavLink>
            ),
          )}
        </nav>
      </aside>
    </>
  )
}
