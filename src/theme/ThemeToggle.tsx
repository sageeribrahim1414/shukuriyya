import { useEffect, useRef, useState } from 'react'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { useTheme, type ThemeChoice } from './ThemeProvider'

const OPTIONS: { id: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'Same as my device', icon: Monitor },
]

/** Sun / moon button with a small menu: Light, Dark, or follow the device. */
export default function ThemeToggle({ className = '', onDark }: { className?: string; onDark?: boolean }) {
  const { choice, resolved, setChoice } = useTheme()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [])

  const Icon = resolved === 'dark' ? Moon : Sun
  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Change theme" title="Theme"
        className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${onDark ? 'text-slate-300 hover:bg-white/10' : 'text-slate-500 hover:bg-white hover:text-slate-800'}`}
      >
        <Icon className="h-[1.15rem] w-[1.15rem]" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1.5 shadow-pop">
          {OPTIONS.map(({ id, label, icon: I }) => (
            <button key={id} role="menuitemradio" aria-checked={choice === id} onClick={() => { setChoice(id); setOpen(false) }}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-50">
              <I className="h-4 w-4 text-slate-400" /> <span className="flex-1">{label}</span>{choice === id && <Check className="h-4 w-4 text-brand-600" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
