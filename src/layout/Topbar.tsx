import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronRight, KeyRound, LogOut, Menu, Search } from 'lucide-react'
import { useAuth } from '../auth/useAuth'
import { flatRoutes } from '../config/menu'
import ThemeToggle from '../theme/ThemeToggle'
import { useBrand } from '../landing/publicInfo'

const ROUTES = flatRoutes()

/** "Find a page": type a few letters of a menu name and jump straight there. Only pages this person may open are listed. */
function PageFinder() {
  const { can } = useAuth()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  const hits = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return []
    return ROUTES.filter((r) => can(...r.perms) && `${r.group ?? ''} ${r.label}`.toLowerCase().includes(t)).slice(0, 7)
  }, [q, can])

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const slash = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(el.tagName) && !el.isContentEditable) { e.preventDefault(); input.current?.focus() }
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', slash)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', slash) }
  }, [])

  const go = (to: string) => { navigate(to); setQ(''); setOpen(false); input.current?.blur() }

  return (
    <div ref={ref} className="relative hidden w-full max-w-xs md:block">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        ref={input}
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0) }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
          else if (e.key === 'Enter' && hits[active]) go(hits[active].to)
          else if (e.key === 'Escape') { setOpen(false); input.current?.blur() }
        }}
        placeholder="Find a page…  ( / )"
        aria-label="Find a page"
        className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-10 pr-3 text-sm outline-none transition placeholder:text-slate-400 focus:border-brand-400 focus:ring-4 focus:ring-brand-100"
      />
      {open && q.trim() && (
        <ul className="absolute left-0 right-0 z-30 mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-pop" role="listbox">
          {hits.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No page matches “{q.trim()}”.</li>}
          {hits.map((h, i) => (
            <li key={h.to} role="option" aria-selected={i === active}>
              <button type="button" onMouseEnter={() => setActive(i)} onClick={() => go(h.to)} className={`flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm ${i === active ? 'bg-brand-50 text-brand-700' : 'text-slate-700'}`}>
                <span className="font-medium">{h.label}</span>
                {h.group && <span className="text-xs text-slate-400">{h.group}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function Topbar({ onMenu }: { onMenu: () => void }) {
  const { profile, signOut } = useAuth()
  const { name: company } = useBrand()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  // Exact page, or the section a sub-page belongs to (e.g. /roles/5 belongs to /roles)
  const here = ROUTES.find((r) => r.to === pathname) ?? ROUTES.find((r) => pathname.startsWith(r.to + '/'))
  const title = here?.label ?? (pathname === '/account' ? 'My account' : company)
  const name = [profile?.firstname, profile?.lastname].filter(Boolean).join(' ') || profile?.username || ''
  const initial = (name || '?').charAt(0).toUpperCase()

  return (
    <header className="no-print sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200/70 bg-page/85 px-4 backdrop-blur-md sm:px-6">
      <button onClick={onMenu} className="rounded-xl p-2 text-slate-600 hover:bg-white lg:hidden" aria-label="Open menu">
        <Menu className="h-5 w-5" />
      </button>

      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
        <span className="hidden max-w-[9rem] shrink-0 truncate text-slate-400 sm:inline" title={company}>{company}</span>
        <ChevronRight className="hidden h-3.5 w-3.5 text-slate-300 sm:inline" />
        {here?.group && (<><span className="hidden truncate text-slate-400 sm:inline">{here.group}</span><ChevronRight className="hidden h-3.5 w-3.5 text-slate-300 sm:inline" /></>)}
        <h1 className="truncate font-semibold text-slate-900">{title}</h1>
      </nav>

      <PageFinder />
      <ThemeToggle />

      <div className="relative" ref={ref}>
        <button
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          className="flex items-center gap-2.5 rounded-xl py-1.5 pl-1.5 pr-2.5 hover:bg-white"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white shadow-brand">{initial}</span>
          <span className="hidden text-left sm:block">
            <span className="block text-[0.8125rem] font-semibold leading-tight text-slate-800">{name}</span>
            <span className="block text-xs leading-tight text-slate-500">{profile?.role_name ?? 'No role'}</span>
          </span>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </button>
        {open && (
          <div role="menu" className="absolute right-0 mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1.5 shadow-pop">
            <div className="border-b border-slate-100 px-4 pb-2.5 pt-1.5 sm:hidden">
              <p className="text-sm font-semibold text-slate-800">{name}</p>
              <p className="text-xs text-slate-500">{profile?.role_name}</p>
            </div>
            <Link to="/account" onClick={() => setOpen(false)} role="menuitem" className="flex items-center gap-2.5 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
              <KeyRound className="h-4 w-4 text-slate-400" /> My account
            </Link>
            <button onClick={() => signOut()} role="menuitem" className="flex w-full items-center gap-2.5 px-4 py-2 text-sm text-red-600 hover:bg-red-50">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
