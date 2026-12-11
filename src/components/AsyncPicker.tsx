import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Search, X } from 'lucide-react'
import { inputCls } from './ui'

export interface PickerOption { id: number; label: string; sub?: string; data?: unknown }

/** A search-as-you-type dropdown. `search` fetches options from the database as the person types. */
export function AsyncPicker({ value, valueLabel, onPick, search, placeholder = 'Search…', disabled, clearable, autoFocus, emptyText = 'No matches', footer }: {
  value: number | null
  valueLabel?: string
  onPick: (o: PickerOption | null) => void
  search: (term: string) => Promise<PickerOption[]>
  placeholder?: string
  disabled?: boolean
  clearable?: boolean
  autoFocus?: boolean
  emptyText?: string
  footer?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [opts, setOpts] = useState<PickerOption[]>([])
  const [busy, setBusy] = useState(false)
  const [hi, setHi] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const seq = useRef(0)

  useEffect(() => {
    if (!open) return
    const mine = ++seq.current
    const t = setTimeout(async () => {
      setBusy(true)
      const r = await search(term).catch(() => [] as PickerOption[])
      if (mine === seq.current) { setOpts(r); setHi(0); setBusy(false) }
    }, term ? 200 : 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, open])

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const choose = (o: PickerOption) => { onPick(o); setOpen(false); setTerm('') }

  return (
    <div ref={box} className="relative">
      <div className={`${inputCls} flex cursor-text items-center gap-2 ${disabled ? 'pointer-events-none opacity-60' : ''}`} onClick={() => setOpen(true)}>
        <Search className="h-4 w-4 shrink-0 text-slate-400" />
        {open || !valueLabel ? (
          <input
            autoFocus={autoFocus || open}
            value={term}
            placeholder={valueLabel || placeholder}
            onChange={(e) => { setTerm(e.target.value); setOpen(true) }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, opts.length - 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
              else if (e.key === 'Enter') { e.preventDefault(); if (opts[hi]) choose(opts[hi]) }
              else if (e.key === 'Escape') setOpen(false)
            }}
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-slate-400"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-slate-900">{valueLabel}</span>
        )}
        {clearable && value != null && !open ? (
          <button type="button" onClick={(e) => { e.stopPropagation(); onPick(null) }} className="rounded p-0.5 text-slate-400 hover:text-slate-700" aria-label="Clear"><X className="h-4 w-4" /></button>
        ) : <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />}
      </div>
      {open && (
        <div className="absolute z-30 mt-1.5 max-h-72 w-full min-w-[16rem] overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-pop" role="listbox">
          {busy && opts.length === 0 && <p className="px-3 py-2.5 text-sm text-slate-400">Searching…</p>}
          {!busy && opts.length === 0 && <p className="px-3 py-2.5 text-sm text-slate-500">{emptyText}</p>}
          {opts.map((o, i) => (
            <button key={o.id} type="button" role="option" aria-selected={o.id === value} onMouseEnter={() => setHi(i)} onClick={() => choose(o)}
              className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${i === hi ? 'bg-brand-50' : ''} ${o.id === value ? 'font-medium text-brand-700' : 'text-slate-800'}`}>
              <span className="truncate">{o.label}</span>
              {o.sub && <span className="shrink-0 text-xs text-slate-400">{o.sub}</span>}
            </button>
          ))}
          {footer}
        </div>
      )}
    </div>
  )
}
