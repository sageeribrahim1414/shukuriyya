/** Horizontal bars for a short ranking. One colour, thin bars with a rounded data end, the value at the tip. */
export interface BarItem { label: string; value: number; sub?: string }

export default function BarList({ items, money, color = '#2a78d6' }: { items: BarItem[]; money: (n: number) => string; color?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <ul className="space-y-3.5">
      {items.map((i) => (
        <li key={i.label}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate font-medium text-slate-800">{i.label}</span>
            <span className="shrink-0 tabular-nums text-slate-900">{money(i.value)}</span>
          </div>
          <div className="h-2 w-full rounded-r-[4px] bg-slate-100" role="presentation">
            <div className="h-2 rounded-r-[4px]" style={{ width: `${Math.max(2, (i.value / max) * 100)}%`, background: color }} />
          </div>
          {i.sub && <p className="mt-0.5 text-xs text-slate-400">{i.sub}</p>}
        </li>
      ))}
    </ul>
  )
}
