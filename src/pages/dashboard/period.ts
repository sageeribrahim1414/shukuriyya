// Dashboard periods: the presets in the dropdown, the date range each one means, and the remembered choice.
// Dates are plain 'YYYY-MM-DD' text (the shop's own calendar day), worked out in UTC so the browser's time zone never shifts them.

export type PresetId =
  | 'today' | 'yesterday' | 'this_week' | 'last_7' | 'last_30' | 'this_month' | 'last_month'
  | 'this_quarter' | 'last_3m' | 'last_6m' | 'this_year' | 'last_year' | 'last_n' | 'custom'

export interface PeriodChoice { preset: PresetId; months: number; from: string; to: string }

export const PRESETS: { id: PresetId; label: string; group: 'Days' | 'Weeks and months' | 'Longer' | 'Flexible' }[] = [
  { id: 'today', label: 'Today', group: 'Days' },
  { id: 'yesterday', label: 'Yesterday', group: 'Days' },
  { id: 'last_7', label: 'Last 7 days', group: 'Days' },
  { id: 'last_30', label: 'Last 30 days', group: 'Days' },
  { id: 'this_week', label: 'This week', group: 'Weeks and months' },
  { id: 'this_month', label: 'This month', group: 'Weeks and months' },
  { id: 'last_month', label: 'Last month', group: 'Weeks and months' },
  { id: 'this_quarter', label: 'This quarter', group: 'Longer' },
  { id: 'last_3m', label: 'Last 3 months', group: 'Longer' },
  { id: 'last_6m', label: 'Last 6 months', group: 'Longer' },
  { id: 'this_year', label: 'This year', group: 'Longer' },
  { id: 'last_year', label: 'Last year', group: 'Longer' },
  { id: 'last_n', label: 'Last … months', group: 'Flexible' },
  { id: 'custom', label: 'Custom dates', group: 'Flexible' },
]

const toDate = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
const fmt = (d: Date) => d.toISOString().slice(0, 10)
export const addDays = (s: string, n: number) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d) }
/** The same day n months earlier, or the last day of that month when it has no such day (31 Mar - 1 month = 28 Feb). */
const addMonths = (s: string, n: number) => {
  const d = toDate(s); const day = d.getUTCDate()
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, last))
  return fmt(d)
}
const firstOfMonth = (s: string) => `${s.slice(0, 8)}01`
const lastOfMonth = (s: string) => { const d = toDate(s); return fmt(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))) }
export const daysBetween = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000) + 1

export const MAX_DAYS = 3660
export const clampMonths = (n: number) => Math.max(1, Math.min(120, Math.round(Number.isFinite(n) ? n : 1)))

/** The first and last day a choice covers, given today's date in the shop. */
export function rangeOf(c: PeriodChoice, today: string): { from: string; to: string } {
  const year = today.slice(0, 4)
  switch (c.preset) {
    case 'today': return { from: today, to: today }
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y } }
    case 'last_7': return { from: addDays(today, -6), to: today }
    case 'last_30': return { from: addDays(today, -29), to: today }
    case 'this_week': { const dow = (toDate(today).getUTCDay() + 6) % 7; return { from: addDays(today, -dow), to: today } }   // weeks start on Monday
    case 'this_month': return { from: firstOfMonth(today), to: today }
    case 'last_month': { const prev = addMonths(firstOfMonth(today), -1); return { from: prev, to: lastOfMonth(prev) } }
    case 'this_quarter': { const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3); return { from: `${year}-${String(q * 3 + 1).padStart(2, '0')}-01`, to: today } }
    case 'last_3m': return { from: addDays(addMonths(today, -3), 1), to: today }
    case 'last_6m': return { from: addDays(addMonths(today, -6), 1), to: today }
    case 'this_year': return { from: `${year}-01-01`, to: today }
    case 'last_year': return { from: `${Number(year) - 1}-01-01`, to: `${Number(year) - 1}-12-31` }
    case 'last_n': return { from: addDays(addMonths(today, -clampMonths(c.months)), 1), to: today }
    case 'custom': return { from: c.from, to: c.to }
  }
}

/** Why a choice cannot be shown, or null when it is fine. */
export function problemWith(c: PeriodChoice, today: string): string | null {
  const { from, to } = rangeOf(c, today)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return 'Choose both dates.'
  if (to < from) return 'The end date is before the start date.'
  if (daysBetween(from, to) > MAX_DAYS) return 'Choose a period of 10 years or less.'
  return null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "5 Dec 2026" */
export const dayText = (s: string) => `${Number(s.slice(8))} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`
/** "1 Dec – 12 Dec 2026", "12 Dec 2026" for a single day, or with both years when they differ. */
export function rangeText(from: string, to: string): string {
  if (from === to) return dayText(from)
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${sameYear ? dayText(from).replace(/ \d{4}$/, '') : dayText(from)} – ${dayText(to)}`
}
export const monthYear = (s: string) => `${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(2, 4)}`
export const dayMonth = (s: string) => `${Number(s.slice(8))} ${MONTHS[Number(s.slice(5, 7)) - 1]}`

export function titleOf(c: PeriodChoice): string {
  if (c.preset === 'last_n') return `Last ${clampMonths(c.months)} ${clampMonths(c.months) === 1 ? 'month' : 'months'}`
  if (c.preset === 'custom') return 'Custom dates'
  return PRESETS.find((p) => p.id === c.preset)?.label ?? 'Today'
}

export const DEFAULT_CHOICE = (today: string): PeriodChoice => ({ preset: 'today', months: 5, from: addDays(today, -6), to: today })

const key = (userId: unknown) => `dash_period_v1_${userId ?? 'me'}`
export function loadChoice(userId: unknown, today: string): PeriodChoice {
  try {
    const v = JSON.parse(localStorage.getItem(key(userId)) ?? 'null') as Partial<PeriodChoice> | null
    if (v && PRESETS.some((p) => p.id === v.preset)) {
      const base = DEFAULT_CHOICE(today)
      const c: PeriodChoice = { preset: v.preset as PresetId, months: clampMonths(v.months ?? base.months), from: typeof v.from === 'string' ? v.from : base.from, to: typeof v.to === 'string' ? v.to : base.to }
      if (!problemWith(c, today)) return c
    }
  } catch { /* private window or damaged value: start on today */ }
  return DEFAULT_CHOICE(today)
}
export function saveChoice(userId: unknown, c: PeriodChoice) { try { localStorage.setItem(key(userId), JSON.stringify(c)) } catch { /* private window */ } }

/** Change between two figures as a percentage, or null when there is nothing to compare with. */
export function change(cur: number, prev: number): { pct: number; dir: 'up' | 'down' | 'flat' } | null {
  if (!Number.isFinite(cur) || !Number.isFinite(prev)) return null
  if (prev === 0) return cur === 0 ? { pct: 0, dir: 'flat' } : null
  const pct = ((cur - prev) / Math.abs(prev)) * 100
  return { pct, dir: Math.abs(pct) < 0.05 ? 'flat' : pct > 0 ? 'up' : 'down' }
}
