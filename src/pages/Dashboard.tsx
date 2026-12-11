import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Banknote, CalendarDays, ChevronRight, CircleDollarSign, Package, PackageSearch, Plus, ShoppingBag, ShoppingCart, Truck, Users, Wallet, type LucideIcon } from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { Row } from '../lib/useResource'
import { useAuth } from '../auth/useAuth'
import { useSite } from '../site/siteContext'
import { Alert, Badge, Card } from '../components/ui'
import { Spinner } from '../components/Brand'
import TrendChart, { type Point } from '../components/charts/TrendChart'
import BarList from '../components/charts/BarList'
import Donut from '../components/charts/Donut'
import { payTone } from './docs/DocumentDetail'
import { useChartColors } from '../theme/chartColors'

interface Summary {
  today: string; suppliers: number; items: number; customers: number; purchases: number; sales: number
  net_sales: number; expenses: number; sales_due: number; purchase_due: number
  today_received: number; today_purchases: number; today_sales: number; today_expenses: number; today_sales_count: number
  monthly: { month: string; sales: number; purchases: number; expenses: number }[]
  top_items: { item: string; qty: number; total: number }[]
  low_stock: { id: number; item: string; stock: number; alert_qty: number }[]
  low_stock_count: number
  recent_sales: { id: number; code: string; date: string; party: string; total: number; payment_status: string }[]
  top_debtors: { party: string; due: number }[]
  top_creditors: { party: string; due: number }[]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`

// Shortcuts offered next to the greeting: the first one this person may use is highlighted.
const SHORTCUTS = [
  { label: 'New Sale', to: '/sales/new', perms: ['sales_add'] },
  { label: 'New Purchase', to: '/purchases/new', perms: ['purchase_add'] },
  { label: 'New Expense', to: '/expenses/new', perms: ['expense_add'] },
  { label: 'New Item', to: '/items/new', perms: ['items_add'] },
  { label: 'New Customer', to: '/customers?new=1', perms: ['customers_add'] },
]

export default function Dashboard() {
  const { profile, can } = useAuth()
  const site = useSite()
  const col = useChartColors()
  const SERIES = [
    { key: 'sales', label: 'Sales (after returns)', color: col.blue },
    { key: 'purchases', label: 'Purchases', color: col.orange },
    { key: 'expenses', label: 'Expenses', color: col.green },
  ]
  const [s, setS] = useState<Summary | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    supabase.rpc('dashboard_summary').then(({ data, error: err }) => {
      if (!alive) return
      if (err) setError(err.message); else setS(data as Summary)
    })
    return () => { alive = false }
  }, [profile?.id])

  const name = profile?.firstname || profile?.username
  const shortcuts = SHORTCUTS.filter((q) => can(...q.perms)).slice(0, 3)

  if (error) return <div className="mx-auto max-w-7xl"><Alert>{error}</Alert></div>
  if (!s) return <div className="flex justify-center py-24 text-brand-500"><Spinner className="h-8 w-8" /></div>

  const points: Point[] = s.monthly.map((m) => ({ label: monthLabel(m.month), sales: m.sales, purchases: m.purchases, expenses: m.expenses }))
  const money = site.money
  const dateText = new Date(s.today + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const net = Number(s.sales_due) - Number(s.purchase_due)

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* ---- greeting ---- */}
      <header className="relative isolate overflow-hidden rounded-[1.25rem] bg-gradient-to-br from-ink-900 via-ink-800 to-ink-700 px-6 py-6 text-white shadow-[0_18px_40px_-20px_rgb(10_35_33/0.7)] sm:px-8 sm:py-7">
        <div className="banner-grid pointer-events-none absolute inset-0 -z-10" />
        <div className="pointer-events-none absolute -right-16 -top-20 -z-10 h-56 w-56 rounded-full bg-amber-400/15 blur-3xl" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-1 bg-[repeating-linear-gradient(135deg,#fbbf24_0_14px,transparent_14px_28px)] opacity-80" />
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-amber-300"><CalendarDays className="h-4 w-4" /> {dateText}</p>
            <h2 className="mt-2 text-3xl font-bold tracking-tight sm:text-[2.15rem]">{greeting}{name ? `, ${name}` : ''}</h2>
            <p className="mt-1.5 text-sm text-white/70">Here's how business is going today.</p>
          </div>
          {shortcuts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              {shortcuts.map((q, i) => (
                <Link key={q.to} to={q.to} className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus:ring-4 ${i === 0 ? 'bg-amber-400 text-ink-900 shadow-[0_8px_20px_-8px_rgb(251_191_36/0.7)] hover:bg-amber-300 focus:ring-amber-200/40' : 'order-first border border-white/20 bg-white/10 text-white hover:bg-white/20 focus:ring-white/20'}`}>
                  <Plus className="h-4 w-4" /> {q.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* ---- today ---- */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Today">
        <Stat icon={CircleDollarSign} tone="blue" label="Sales today" value={money(s.today_sales)} hint={`${s.today_sales_count} ${s.today_sales_count === 1 ? 'sale' : 'sales'}`} hintTone="brand" />
        <Stat icon={Banknote} tone="green" label="Money received today" value={money(s.today_received)} hint="after refunds" />
        <Stat icon={ShoppingBag} tone="amber" label="Purchases today" value={money(s.today_purchases)} />
        <Stat icon={Wallet} tone="rose" label="Expenses today" value={money(s.today_expenses)} />
      </section>

      {/* ---- trend + balances ---- */}
      <div className="grid gap-6 xl:grid-cols-[1.75fr_1fr]">
        <Card className="p-5 sm:p-6">
          <TrendChart title="Business activity" subtitle="The last 12 months" points={points} series={SERIES} money={money} />
        </Card>

        <Card className="p-5 sm:p-6">
          <h3 className="text-base font-semibold text-slate-900">Balances</h3>
          <p className="mb-5 mt-0.5 text-sm text-slate-500">Who owes whom right now</p>
          <Donut
            center={money(Math.abs(net))}
            centerLabel={net >= 0 ? 'net owed to you' : 'net you owe'}
            slices={[
              { label: 'Customers owe you', value: Number(s.sales_due), color: col.green, display: money(s.sales_due) },
              { label: 'You owe suppliers', value: Number(s.purchase_due), color: col.orange, display: money(s.purchase_due) },
            ]}
          />
        </Card>
      </div>

      {/* ---- recent sales + needs attention ---- */}
      <div className="grid gap-6 xl:grid-cols-[1.75fr_1fr]">
        <Card className="p-5 sm:p-6">
          <CardHead title="Recent sales" sub="The latest invoices" icon={ShoppingCart} link={can('sales_view') ? { to: '/sales', label: 'All sales' } : undefined} />
          {s.recent_sales.length === 0 ? <p className="py-8 text-center text-sm text-slate-500">No sales yet.</p> : (
            <div className="-mx-1 overflow-x-auto px-1">
              <table className="w-full min-w-[24rem] text-left text-sm">
                <tbody className="divide-y divide-slate-100">
                  {s.recent_sales.map((r: Row) => (
                    <tr key={r.id}>
                      <td className="py-3 pr-3"><span className="font-mono text-xs font-medium text-slate-600">{r.code}</span><br /><span className="text-xs text-slate-400">{r.date}</span></td>
                      <td className="py-3 pr-3 font-medium text-slate-800">{r.party}</td>
                      <td className="py-3 pr-3 text-right font-medium tabular-nums text-slate-900">{money(r.total)}</td>
                      <td className="py-3 text-right"><Badge tone={payTone(r.payment_status)}>{r.payment_status ?? 'Unpaid'}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="p-5 sm:p-6">
          <CardHead title="Needs attention" sub="Items running low" icon={Package} badge={s.low_stock_count > 0 ? s.low_stock_count : undefined} link={can('stock_report') ? { to: '/reports/stock', label: 'Stock report' } : undefined} />
          {s.low_stock.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-slate-500"><PackageSearch className="h-8 w-8 text-slate-300" />Nothing is below its alert level.</div>
          ) : (
            <ul className="space-y-1">
              {s.low_stock.map((i) => {
                const out = Number(i.stock) <= 0
                return (
                  <li key={i.id} className="flex items-center gap-3 rounded-xl px-1 py-2">
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${out ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'}`}><AlertTriangle className="h-[1.1rem] w-[1.1rem]" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-800">{i.item}</p>
                      <p className="text-xs text-slate-500">{out ? 'Out of stock' : 'Low stock'} · alert at {i.alert_qty}</p>
                    </div>
                    <b className={`shrink-0 text-sm tabular-nums ${out ? 'text-red-600' : 'text-slate-900'}`}>{Number(i.stock)}</b>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>

      {/* ---- rankings ---- */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5 sm:p-6">
          <CardHead title="Best sellers" sub="Last 30 days" icon={ShoppingCart} />
          {s.top_items.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No sales in the last 30 days.</p> : <BarList money={money} items={s.top_items.map((i) => ({ label: i.item, value: Number(i.total), sub: `${Number(i.qty).toLocaleString()} sold` }))} />}
        </Card>
        <Card className="p-5 sm:p-6">
          <CardHead title="Who owes you most" sub="Unpaid customer balances" icon={Users} />
          {s.top_debtors.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody owes anything.</p> : <BarList money={money} color={col.orange} items={s.top_debtors.map((d) => ({ label: d.party, value: Number(d.due) }))} />}
        </Card>
        <Card className="p-5 sm:p-6">
          <CardHead title="Who you owe most" sub="Unpaid supplier balances" icon={Truck} />
          {s.top_creditors.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">You owe no supplier.</p> : <BarList money={money} color={col.purple} items={s.top_creditors.map((d) => ({ label: d.party, value: Number(d.due) }))} />}
        </Card>
      </div>

      {/* ---- to date ---- */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="The business to date">
        <Stat icon={CircleDollarSign} tone="blue" label="Total sales (net of returns)" value={money(s.net_sales)} hint={`${s.sales.toLocaleString()} sales`} />
        <Stat icon={Wallet} tone="rose" label="Total expenses" value={money(s.expenses)} />
        <Stat icon={Users} tone="violet" label="Customers" value={s.customers.toLocaleString()} hint={`${s.suppliers.toLocaleString()} ${s.suppliers === 1 ? 'supplier' : 'suppliers'}`} />
        <Stat icon={Package} tone="amber" label="Items in the catalogue" value={s.items.toLocaleString()} hint={`${s.purchases.toLocaleString()} purchases received`} />
      </section>
    </div>
  )
}

const ACCENT: Record<string, string> = { blue: 'border-brand-500', green: 'border-emerald-500', amber: 'border-amber-400', rose: 'border-rose-400', violet: 'border-violet-400' }
const TONES: Record<string, string> = { blue: 'bg-brand-50 text-brand-600', green: 'bg-emerald-50 text-emerald-600', amber: 'bg-amber-50 text-amber-600', rose: 'bg-rose-50 text-rose-600', violet: 'bg-violet-50 text-violet-600' }

function Stat({ icon: Icon, tone, label, value, hint, hintTone }: { icon: LucideIcon; tone: string; label: string; value: string; hint?: string; hintTone?: 'brand' }) {
  return (
    <div className={`min-w-0 rounded-[var(--radius-card)] border-t-[3px] bg-white p-5 shadow-card ${ACCENT[tone]}`}>
      <div className="flex items-start justify-between gap-3">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${TONES[tone]}`}><Icon className="h-5 w-5" /></span>
        {hint && <span className={`pt-1 text-right text-xs font-semibold ${hintTone === 'brand' ? 'text-brand-600' : 'text-slate-400'}`}>{hint}</span>}
      </div>
      <p className="mt-5 text-sm text-slate-500">{label}</p>
      <p className={`mt-0.5 whitespace-nowrap font-bold leading-tight tracking-tight text-slate-900 ${value.length <= 11 ? 'text-[1.7rem]' : value.length <= 14 ? 'text-[1.45rem]' : 'text-[1.2rem]'}`}>{value}</p>
    </div>
  )
}

function CardHead({ title, sub, icon: Icon, badge, link }: { title: string; sub?: string; icon: LucideIcon; badge?: number; link?: { to: string; label: string } }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900"><Icon className="h-[1.1rem] w-[1.1rem] text-slate-400" /> {title} {badge !== undefined && <Badge tone="amber">{badge}</Badge>}</h3>
        {sub && <p className="mt-0.5 text-sm text-slate-500">{sub}</p>}
      </div>
      {link && <Link to={link.to} className="shrink-0 pt-0.5 text-sm font-medium text-brand-600 hover:text-brand-700">{link.label}</Link>}
    </div>
  )
}

