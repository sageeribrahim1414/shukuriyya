import { CalendarRange, Loader2 } from 'lucide-react'
import { inputCls } from '../../components/ui'
import { PRESETS, clampMonths, problemWith, rangeOf, rangeText, type PeriodChoice, type PresetId } from './period'

const GROUPS = ['Days', 'Weeks and months', 'Longer', 'Flexible'] as const

/** The period picker above the dashboard cards: one choice drives every figure, the chart and the best sellers. */
export default function PeriodBar({ choice, today, onChange, busy, prevText }: {
  choice: PeriodChoice; today: string; onChange: (c: PeriodChoice) => void; busy: boolean; prevText: string | null
}) {
  const { from, to } = rangeOf(choice, today)
  const problem = problemWith(choice, today)
  const set = (patch: Partial<PeriodChoice>) => onChange({ ...choice, ...patch })
  // switching to Custom starts from what is on screen, so the dates are never blank
  const pick = (preset: PresetId) => (preset === 'custom' ? set({ preset, from, to }) : set({ preset }))

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[var(--radius-card)] border border-slate-200/80 bg-white px-5 py-3.5 shadow-card" role="group" aria-label="Dashboard period">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <CalendarRange className="h-4 w-4 text-brand-600" /> Overview
          {busy && <Loader2 className="h-4 w-4 animate-spin text-slate-400" aria-label="Updating" />}
        </p>
        <p className="mt-0.5 text-sm text-slate-600">{problem ? <span className="text-red-600">{problem}</span> : rangeText(from, to)}</p>
        {!problem && prevText && <p className="text-xs text-slate-400">Compared with {prevText}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {choice.preset === 'last_n' && (
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="number" min={1} max={120} step={1} className={`${inputCls} !w-20`} value={choice.months} aria-label="Number of months"
              onChange={(e) => set({ months: e.target.value === '' ? 1 : clampMonths(Number(e.target.value)) })} />
            months
          </label>
        )}
        {choice.preset === 'custom' && (
          <>
            <input type="date" className={`${inputCls} !w-auto`} value={choice.from} max={choice.to || undefined} onChange={(e) => set({ from: e.target.value })} aria-label="From date" />
            <span className="text-sm text-slate-400">to</span>
            <input type="date" className={`${inputCls} !w-auto`} value={choice.to} min={choice.from || undefined} onChange={(e) => set({ to: e.target.value })} aria-label="To date" />
          </>
        )}
        <select className={`${inputCls} !w-auto min-w-[10.5rem] font-medium`} value={choice.preset} onChange={(e) => pick(e.target.value as PresetId)} aria-label="Period">
          {GROUPS.map((g) => (
            <optgroup key={g} label={g}>
              {PRESETS.filter((p) => p.group === g).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
    </div>
  )
}
