import { useId, useMemo, useRef, useState } from 'react'
import { Table2, LineChart as LineIcon } from 'lucide-react'

export interface Series { key: string; label: string; color: string }
export interface Point { label: string; [key: string]: number | string }

const compact = (n: number) => {
  const a = Math.abs(n)
  if (a >= 1e9) return `${+(n / 1e9).toFixed(1)}B`
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `${+(n / 1e3).toFixed(1)}K`
  return String(Math.round(n))
}
const niceMax = (v: number) => {
  if (v <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  const f = v / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
}

/** Multi-series line chart: thin lines, light grid, legend, hover read-out and a table view. */
export default function TrendChart({ points, series, money, title, subtitle }: { points: Point[]; series: Series[]; money: (n: number) => string; title: string; subtitle?: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const [asTable, setAsTable] = useState(false)
  const box = useRef<SVGSVGElement>(null)
  const id = useId()

  const W = 760, H = 280, L = 52, R = 16, T = 14, B = 34
  const iw = W - L - R, ih = H - T - B
  const max = useMemo(() => niceMax(Math.max(0, ...points.flatMap((p) => series.map((s) => Number(p[s.key]) || 0)))), [points, series])
  const x = (i: number) => L + (points.length <= 1 ? iw / 2 : (i / (points.length - 1)) * iw)
  const y = (v: number) => T + ih - (v / max) * ih
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max)
  const path = (key: string) => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(Number(p[key]) || 0).toFixed(1)}`).join(' ')

  function onMove(e: React.MouseEvent<SVGSVGElement>) {
    const r = box.current!.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const i = Math.round(((px - L) / iw) * (points.length - 1))
    setHover(Math.max(0, Math.min(points.length - 1, i)))
  }

  return (
    <figure className="m-0" aria-labelledby={`${id}-t`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <figcaption id={`${id}-t`} className="text-base font-semibold text-slate-900">{title}</figcaption>
          {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-4">
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Legend">
            {series.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 rounded-full" style={{ background: s.color }} /> {s.label}</li>
            ))}
          </ul>
          <button type="button" onClick={() => setAsTable((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800" aria-pressed={asTable}>
            {asTable ? <LineIcon className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />} {asTable ? 'Chart' : 'Table'}
          </button>
        </div>
      </div>

      {asTable ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-400"><tr><th className="py-2 pr-3 font-medium">Period</th>{series.map((s) => <th key={s.key} className="py-2 pr-3 text-right font-medium">{s.label}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {points.map((p) => <tr key={p.label}><td className="py-1.5 pr-3 text-slate-600">{p.label}</td>{series.map((s) => <td key={s.key} className="py-1.5 pr-3 text-right tabular-nums text-slate-800">{money(Number(p[s.key]) || 0)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg ref={box} viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`${title}. Use the Table button for exact values.`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} style={{ stroke: 'var(--chart-grid)' }} strokeWidth="1" />
                <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" style={{ fill: 'var(--chart-text)' }}>{compact(t)}</text>
              </g>
            ))}
            {points.map((p, i) => (i % Math.ceil(points.length / 8) === 0 || i === points.length - 1) && (
              <text key={p.label} x={x(i)} y={H - 10} textAnchor="middle" fontSize="11" style={{ fill: 'var(--chart-text)' }}>{p.label}</text>
            ))}
            {/* soft wash under the first series only */}
            {series[0] && points.length > 1 && <path d={`${path(series[0].key)} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={series[0].color} opacity="0.08" />}
            {series.map((s) => <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
            {/* end markers with a surface ring */}
            {points.length > 0 && series.map((s) => <circle key={s.key} cx={x(points.length - 1)} cy={y(Number(points[points.length - 1][s.key]) || 0)} r="4.5" fill={s.color} strokeWidth="2" style={{ stroke: 'var(--chart-ring)' }} />)}
            {hover != null && (
              <g pointerEvents="none">
                <line x1={x(hover)} x2={x(hover)} y1={T} y2={T + ih} strokeWidth="1" style={{ stroke: 'var(--chart-text)' }} />
                {series.map((s) => <circle key={s.key} cx={x(hover)} cy={y(Number(points[hover][s.key]) || 0)} r="4.5" fill={s.color} strokeWidth="2" style={{ stroke: 'var(--chart-ring)' }} />)}
              </g>
            )}
          </svg>
          {hover != null && (
            <div className="pointer-events-none absolute top-2 z-10 min-w-[11rem] rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs shadow-pop"
              style={{ left: `${Math.min(Math.max((x(hover) / W) * 100, 14), 78)}%`, transform: 'translateX(-50%)' }}>
              <p className="mb-1.5 font-semibold text-slate-900">{points[hover].label}</p>
              {series.map((s) => (
                <p key={s.key} className="flex items-center justify-between gap-4 py-0.5 text-slate-600">
                  <span className="flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} /> {s.label}</span>
                  <span className="font-medium tabular-nums text-slate-900">{money(Number(points[hover][s.key]) || 0)}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </figure>
  )
}
