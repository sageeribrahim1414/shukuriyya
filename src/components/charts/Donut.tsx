/** Ring chart for a short list of parts of a whole, with the figure in the middle and a legend that carries every value. */
export interface Slice { label: string; value: number; color: string; display: string }

export default function Donut({ slices, center, centerLabel }: { slices: Slice[]; center: string; centerLabel: string }) {
  const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0)
  const R = 52, C = 2 * Math.PI * R, GAP = total > 0 && slices.filter((s) => s.value > 0).length > 1 ? 3 : 0
  let offset = 0

  return (
    <div className="flex flex-col items-center gap-6">
      <svg viewBox="0 0 140 140" className="h-40 w-40 shrink-0" role="img" aria-label={`${centerLabel}: ${center}. ${slices.map((s) => `${s.label} ${s.display}`).join(', ')}`}>
        <circle cx="70" cy="70" r={R} fill="none" strokeWidth="16" style={{ stroke: 'var(--chart-track)' }} />
        {total > 0 && slices.map((s) => {
          if (s.value <= 0) return null
          const len = (s.value / total) * C
          const el = (
            <circle key={s.label} cx="70" cy="70" r={R} fill="none" stroke={s.color} strokeWidth="16" strokeLinecap="butt"
              strokeDasharray={`${Math.max(0, len - GAP)} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 70 70)" />
          )
          offset += len
          return el
        })}
        <text x="70" y="68" textAnchor="middle" fontSize={center.length > 11 ? 12 : center.length > 8 ? 15 : 19} fontWeight="700" style={{ fill: 'var(--color-slate-900)' }}>{center}</text>
        <text x="70" y="86" textAnchor="middle" fontSize="10" style={{ fill: 'var(--chart-text)' }}>{centerLabel}</text>
      </svg>
      <ul className="w-full min-w-0 divide-y divide-slate-100 text-sm">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
              <span className="min-w-0 leading-tight"><span className="block text-slate-700">{s.label}</span><span className="block text-xs tabular-nums text-slate-400">{total > 0 ? Math.round((Math.max(0, s.value) / total) * 100) : 0}% of the total</span></span>
            </span>
            <b className="shrink-0 font-semibold tabular-nums text-slate-900">{s.display}</b>
          </li>
        ))}
      </ul>
    </div>
  )
}
