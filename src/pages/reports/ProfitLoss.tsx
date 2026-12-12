import { useState } from 'react'
import { Printer } from 'lucide-react'
import type { Row } from '../../lib/useResource'
import { useSite } from '../../site/siteContext'
import { Alert, Button, Card, PageHeader } from '../../components/ui'
import { Spinner } from '../../components/Brand'
import { DateRange, useReport } from './ReportPage'
import ReportPage from './ReportPage'
import { PROFIT_BY_INVOICE, PROFIT_BY_ITEM, emptyFilters, type ReportDef } from './reportDefs'

const SUMMARY: ReportDef = {
  id: 'profit-loss', title: 'Profit & Loss', subtitle: '', fn: 'report_profit_loss', filters: ['dates'], params: (f) => ({ p_from: f.from || null, p_to: f.to || null }), columns: [], totals: [],
}
const TABS = [['summary', 'Summary'], ['item', 'By item'], ['invoice', 'By invoice']] as const

export default function ProfitLoss() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('summary')
  return (
    <div className="mx-auto max-w-7xl">
      <div className="no-print mb-5 flex gap-1 rounded-xl bg-slate-200/60 p-1 sm:inline-flex" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`flex-1 rounded-lg px-4 py-1.5 text-sm font-medium sm:flex-none ${tab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{label}</button>
        ))}
      </div>
      {tab === 'summary' && <Summary />}
      {tab === 'item' && <ReportPage def={PROFIT_BY_ITEM} />}
      {tab === 'invoice' && <ReportPage def={PROFIT_BY_INVOICE} />}
    </div>
  )
}

function Summary() {
  const site = useSite()
  const [f, setF] = useState(() => emptyFilters(SUMMARY))
  const { data, error, loading } = useReport(SUMMARY, f, 0, 0)
  const d = data as unknown as Row | null
  const m = site.money

  return (
    <>
      <PageHeader title="Profit & Loss" subtitle="What the business earned after the cost of goods, tax and expenses." actions={<Button variant="secondary" onClick={() => window.print()} disabled={!d}><Printer className="h-4 w-4" /> Print</Button>} />
      <Card className="no-print mb-5 p-4 sm:p-5"><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Period</p><DateRange from={f.from} to={f.to} onChange={(a, b) => setF({ ...f, from: a, to: b })} /></Card>
      <div className="hidden print:mb-4 print:block"><h2 className="text-lg font-semibold">{site.siteName} · Profit &amp; Loss</h2><p className="text-sm text-slate-600">{f.from || f.to ? `${f.from || 'start'} to ${f.to || 'today'}` : 'All dates'}</p></div>
      {error && <Alert>{error}</Alert>}
      {!d ? <div className="flex justify-center py-20 text-brand-500"><Spinner className="h-8 w-8" /></div> : (
        <div className={`space-y-5 ${loading ? 'opacity-60' : ''}`}>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div className={`rounded-[var(--radius-card)] p-6 shadow-card ${Number(d.net_profit) >= 0 ? 'bg-gradient-to-br from-emerald-600 to-emerald-800' : 'bg-gradient-to-br from-red-600 to-red-800'} text-white`}>
              <p className="text-sm opacity-80">{Number(d.net_profit) >= 0 ? 'Net profit' : 'Net loss'}</p>
              <p className="mt-1 text-4xl font-semibold tracking-tight">{m(d.net_profit)}</p>
              <p className="mt-2 text-xs opacity-80">Gross profit less tax, expenses and damages</p>
            </div>
            <Stat label="Gross profit" value={m(d.gross_profit)} hint="Sales less cost of goods, after returns" />
            <Stat label="Expenses" value={m(d.expenses)} hint="Everything spent in the period" />
            <Stat label="Damages" value={m(d.damages)} hint="Goods broken, spoiled or lost, at cost" />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="How the profit is worked out" rows={[
              ['Sales (item totals)', m(d.net_sales)], ['− Sales returned', m(d.returns)], ['− Cost of goods sold', m(d.cost_of_goods_sold)],
              ['= Gross profit', m(d.gross_profit), true], ['− Tax collected (net of returns)', m(Number(d.sales_tax) - Number(d.sales_return_tax))], ['− Expenses', m(d.expenses)], ['− Damages (loss of goods)', m(d.damages)], ['= Net profit', m(d.net_profit), true],
            ]} />
            <Section title={`Sales · ${Number(d.sales_count).toLocaleString()} invoices`} rows={[
              ['Sales total (before tax)', m(d.sales_total)], ['Tax', m(d.sales_tax)], ['Other charges', m(d.sales_other_charges)], ['Invoice discounts', m(d.sales_discount)], ['Received', m(d.sales_paid)], ['Still owed by customers', m(d.sales_due), true],
            ]} />
            <Section title="Sales returns" rows={[['Returned (before tax)', m(d.sales_return_total)], ['Tax', m(d.sales_return_tax)], ['Refunded', m(d.sales_return_paid)], ['Refund still owed', m(d.sales_return_due), true]]} />
            <Section title={`Purchases · ${Number(d.purchase_count).toLocaleString()} received`} rows={[
              ['Purchases (before tax)', m(d.purchase_total)], ['Tax', m(d.purchase_tax)], ['Other charges', m(d.purchase_other_charges)], ['Discounts', m(d.purchase_discount)], ['Paid', m(d.purchase_paid)], ['Still owed to suppliers', m(d.purchase_due), true],
            ]} />
            <Section title="Purchase returns" rows={[['Returned (before tax)', m(d.purchase_return_total)], ['Tax', m(d.purchase_return_tax)], ['Received back', m(d.purchase_return_paid)], ['Still owed to us', m(d.purchase_return_due), true]]} />
            <Section title="Stock" rows={[['Opening stock value (at cost)', m(d.opening_stock_price)]]} />
          </div>
        </div>
      )}
    </>
  )
}

const Stat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="rounded-[var(--radius-card)] bg-white p-6 shadow-card"><p className="text-sm text-slate-500">{label}</p><p className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">{value}</p>{hint && <p className="mt-2 text-xs text-slate-400">{hint}</p>}</div>
)

function Section({ title, rows }: { title: string; rows: [string, string, boolean?][] }) {
  return (
    <Card className="p-5 sm:p-6">
      <h3 className="mb-3 text-sm font-semibold text-slate-900">{title}</h3>
      <dl>
        {rows.map(([k, v, strong]) => (
          <div key={k} className={`flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0 ${strong ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
            <dt>{k}</dt><dd className="tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}
