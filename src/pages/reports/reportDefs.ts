import { todayLocal } from '../../lib/date'
import type { Row } from '../../lib/useResource'

export type FilterKey = 'dates' | 'party' | 'status' | 'payType' | 'item' | 'category' | 'brand' | 'expCategory' | 'asOf' | 'low' | 'group'

export interface ColDef { header: string; key: string; kind?: 'text' | 'money' | 'qty' | 'badge' | 'days' | 'profit'; align?: 'right'; strong?: boolean; totalKey?: string }
export interface TotalDef { key: string; label: string; kind?: 'money' | 'qty' }

export interface FilterState {
  from: string; to: string; party: { id: number; label: string } | null; item: { id: number; label: string } | null
  status: string; type: string; category: string; brand: string; asOf: string; low: boolean; group: string
}

export interface ReportDef {
  id: string; title: string; subtitle: string
  fn: string
  filters: FilterKey[]
  party?: 'customer' | 'supplier'
  /** Named parameters for the database function (paging is added by the page). */
  params: (f: FilterState) => Record<string, unknown>
  columns: ColDef[] | ((f: FilterState) => ColDef[])
  totals: TotalDef[]
  minWidth?: string
}

const nz = (v: string) => (v === '' ? null : v)
const ni = (v: string) => (v === '' ? null : Number(v))
export const colsOf = (def: ReportDef, f: FilterState) => (typeof def.columns === 'function' ? def.columns(f) : def.columns)

/** Reports that cover a period start on the current month; stock and expiry have no period. */
export function emptyFilters(def: ReportDef): FilterState {
  const d = new Date()
  const first = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
  return { from: def.filters.includes('dates') ? first : '', to: def.filters.includes('dates') ? todayLocal() : '', party: null, item: null, status: '', type: '', category: '', brand: '', asOf: todayLocal(), low: false, group: 'item' }
}

const doc = (o: { code?: string; party?: string; pcode?: string; extra?: ColDef[]; total?: ColDef[] }): ColDef[] => [
  { header: 'Number', key: 'code', strong: true }, { header: 'Date', key: 'date' }, ...(o.extra ?? []),
  { header: o.party ?? 'Customer', key: 'party', strong: true }, ...(o.total ?? []),
]
const money3: ColDef[] = [
  { header: 'Total', key: 'total', kind: 'money', totalKey: 'total' }, { header: 'Paid', key: 'paid', kind: 'money', totalKey: 'paid' }, { header: 'Due', key: 'due', kind: 'money', totalKey: 'due' },
]
const totals3: TotalDef[] = [{ key: 'total', label: 'Total' }, { key: 'paid', label: 'Paid' }, { key: 'due', label: 'Due' }]

export const REPORTS: ReportDef[] = [
  {
    id: 'sales', title: 'Sales report', subtitle: 'Final sales, with what was paid and what is still owed.', fn: 'report_sales', filters: ['dates', 'party', 'status'], party: 'customer',
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_customer: f.party?.id ?? null, p_status: nz(f.status) }),
    columns: [...doc({ party: 'Customer', total: [...money3, { header: 'Days open', key: 'days_open', kind: 'days' }] })], totals: totals3,
  },
  {
    id: 'sales-items', title: 'Sales items report', subtitle: 'Every item line sold, by invoice.', fn: 'report_item_sales', filters: ['dates', 'item', 'category'],
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_item: f.item?.id ?? null, p_category: ni(f.category) }),
    columns: [{ header: 'Date', key: 'date' }, { header: 'Invoice', key: 'code', strong: true }, { header: 'Customer', key: 'party' }, { header: 'Item', key: 'item', strong: true },
      { header: 'Qty', key: 'qty', kind: 'qty', totalKey: 'qty' }, { header: 'Total', key: 'total', kind: 'money', totalKey: 'total' }],
    totals: [{ key: 'qty', label: 'Quantity sold', kind: 'qty' }, { key: 'total', label: 'Sales value' }],
  },
  {
    id: 'sales-payments', title: 'Sales payments', subtitle: 'Money received from customers.', fn: 'report_sales_payments', filters: ['dates', 'party', 'payType'], party: 'customer',
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_customer: f.party?.id ?? null, p_type: nz(f.type) }),
    columns: [{ header: 'Date', key: 'date' }, { header: 'Invoice', key: 'code', strong: true }, { header: 'Customer', key: 'party' }, { header: 'Type', key: 'type' }, { header: 'Note', key: 'note' },
      { header: 'Amount', key: 'amount', kind: 'money', totalKey: 'amount' }, { header: 'Received by', key: 'by' }],
    totals: [{ key: 'amount', label: 'Total received' }],
  },
  {
    id: 'sales-returns', title: 'Sales return report', subtitle: 'Goods customers brought back, and the refunds.', fn: 'report_sales_returns', filters: ['dates', 'party'], party: 'customer',
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_customer: f.party?.id ?? null }),
    columns: [{ header: 'Return', key: 'code', strong: true }, { header: 'Date', key: 'date' }, { header: 'Invoice', key: 'invoice' }, { header: 'Customer', key: 'party', strong: true },
      { header: 'Total', key: 'total', kind: 'money', totalKey: 'total' }, { header: 'Refunded', key: 'paid', kind: 'money', totalKey: 'paid' }, { header: 'Still owed', key: 'due', kind: 'money', totalKey: 'due' }],
    totals: [{ key: 'total', label: 'Total returned' }, { key: 'paid', label: 'Refunded' }, { key: 'due', label: 'Still owed' }],
  },
  {
    id: 'purchases', title: 'Purchase report', subtitle: 'Received purchases, with what was paid and what is still owed.', fn: 'report_purchases', filters: ['dates', 'party', 'status'], party: 'supplier',
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_supplier: f.party?.id ?? null, p_status: nz(f.status) }),
    columns: [...doc({ party: 'Supplier', total: [...money3, { header: 'Days open', key: 'days_open', kind: 'days' }] })], totals: totals3,
  },
  {
    id: 'purchase-items', title: 'Purchase items report', subtitle: 'Every item line bought, by purchase.', fn: 'report_item_purchases', filters: ['dates', 'item'],
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_item: f.item?.id ?? null }),
    columns: [{ header: 'Date', key: 'date' }, { header: 'Purchase', key: 'code', strong: true }, { header: 'Supplier', key: 'party' }, { header: 'Item', key: 'item', strong: true },
      { header: 'Qty', key: 'qty', kind: 'qty', totalKey: 'qty' }, { header: 'Total', key: 'total', kind: 'money', totalKey: 'total' }],
    totals: [{ key: 'qty', label: 'Quantity bought', kind: 'qty' }, { key: 'total', label: 'Purchase value' }],
  },
  {
    id: 'purchase-payments', title: 'Purchase payments', subtitle: 'Money paid to suppliers.', fn: 'report_purchase_payments', filters: ['dates', 'party', 'payType'], party: 'supplier',
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_supplier: f.party?.id ?? null, p_type: nz(f.type) }),
    columns: [{ header: 'Date', key: 'date' }, { header: 'Purchase', key: 'code', strong: true }, { header: 'Supplier', key: 'party' }, { header: 'Type', key: 'type' }, { header: 'Note', key: 'note' },
      { header: 'Amount', key: 'amount', kind: 'money', totalKey: 'amount' }, { header: 'Paid by', key: 'by' }],
    totals: [{ key: 'amount', label: 'Total paid' }],
  },
  {
    id: 'purchase-returns', title: 'Purchase return report', subtitle: 'Goods sent back to suppliers.', fn: 'report_purchase_returns', filters: ['dates', 'party'], party: 'supplier',
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_supplier: f.party?.id ?? null }),
    columns: [{ header: 'Return', key: 'code', strong: true }, { header: 'Date', key: 'date' }, { header: 'Purchase', key: 'invoice' }, { header: 'Supplier', key: 'party', strong: true },
      { header: 'Total', key: 'total', kind: 'money', totalKey: 'total' }, { header: 'Received back', key: 'paid', kind: 'money', totalKey: 'paid' }, { header: 'Still owed to us', key: 'due', kind: 'money', totalKey: 'due' }],
    totals: [{ key: 'total', label: 'Total returned' }, { key: 'paid', label: 'Received back' }, { key: 'due', label: 'Still owed to us' }],
  },
  {
    id: 'expenses', title: 'Expense report', subtitle: 'Everything spent running the business.', fn: 'report_expenses', filters: ['dates', 'expCategory'],
    params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to), p_category: ni(f.category) }),
    columns: [{ header: 'Date', key: 'date' }, { header: 'Code', key: 'code', strong: true }, { header: 'Category', key: 'category' }, { header: 'Spent on', key: 'for_what' }, { header: 'Reference', key: 'reference' },
      { header: 'Note', key: 'note' }, { header: 'Amount', key: 'amount', kind: 'money', totalKey: 'amount' }, { header: 'By', key: 'by' }],
    totals: [{ key: 'amount', label: 'Total expenses' }],
  },
  {
    id: 'stock', title: 'Stock report', subtitle: 'What is on the shelves and what it is worth at cost.', fn: 'report_stock', filters: ['brand', 'category', 'item', 'low', 'group'],
    params: (f) => ({ p_brand: ni(f.brand), p_category: ni(f.category), p_item: f.item?.id ?? null, p_low: f.low, p_group: f.group }),
    columns: (f) => f.group === 'item'
      ? [{ header: 'Code', key: 'code' }, { header: 'Item', key: 'item', strong: true }, { header: 'Brand', key: 'brand' }, { header: 'Category', key: 'category' }, { header: 'Cost', key: 'purchase_price', kind: 'money' },
         { header: 'Price', key: 'sales_price', kind: 'money' }, { header: 'Stock', key: 'stock', kind: 'qty', totalKey: 'stock' }, { header: 'Stock value', key: 'stock_value', kind: 'money', totalKey: 'stock_value' }]
      : [{ header: f.group === 'brand' ? 'Brand' : 'Category', key: 'name', strong: true }, { header: 'Items', key: 'items', kind: 'qty' }, { header: 'Stock', key: 'stock', kind: 'qty', totalKey: 'stock' }, { header: 'Stock value', key: 'stock_value', kind: 'money', totalKey: 'stock_value' }],
    totals: [{ key: 'stock', label: 'Units in stock', kind: 'qty' }, { key: 'stock_value', label: 'Stock value (at cost)' }],
  },
  {
    id: 'expired-items', title: 'Expired items', subtitle: 'Items past their expiry date.', fn: 'report_expired_items', filters: ['asOf', 'item'],
    params: (f) => ({ p_to: nz(f.asOf), p_item: f.item?.id ?? null }),
    columns: [{ header: 'Code', key: 'code' }, { header: 'Item', key: 'item', strong: true }, { header: 'Lot', key: 'lot' }, { header: 'Expiry date', key: 'expire_date' }, { header: 'Days past', key: 'days_past', kind: 'qty' }, { header: 'Stock', key: 'stock', kind: 'qty', totalKey: 'stock' }],
    totals: [{ key: 'stock', label: 'Units expired', kind: 'qty' }],
  },
]

export const PROFIT_BY_ITEM: ReportDef = {
  id: 'profit-by-item', title: 'Profit by item', subtitle: 'Sales less returns, against what the goods cost.', fn: 'report_profit_by_item', filters: ['dates'],
  params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to) }),
  columns: [{ header: 'Code', key: 'code' }, { header: 'Item', key: 'item', strong: true }, { header: 'Sold', key: 'sold_qty', kind: 'qty' }, { header: 'Returned', key: 'returned_qty', kind: 'qty' },
    { header: 'Net qty', key: 'net_qty', kind: 'qty', totalKey: 'net_qty' }, { header: 'Sales', key: 'sales', kind: 'money', totalKey: 'sales' }, { header: 'Cost', key: 'cost', kind: 'money', totalKey: 'cost' },
    { header: 'Profit', key: 'profit', kind: 'profit', totalKey: 'profit' }],
  totals: [{ key: 'sales', label: 'Net sales' }, { key: 'cost', label: 'Cost of goods' }, { key: 'profit', label: 'Profit' }],
}
export const PROFIT_BY_INVOICE: ReportDef = {
  id: 'profit-by-invoice', title: 'Profit by invoice', subtitle: 'Each final sale against its cost; returns and invoice discounts are taken off.', fn: 'report_profit_by_invoice', filters: ['dates'],
  params: (f) => ({ p_from: nz(f.from), p_to: nz(f.to) }),
  columns: [{ header: 'Invoice', key: 'code', strong: true }, { header: 'Date', key: 'date' }, { header: 'Customer', key: 'party' }, { header: 'Sales', key: 'sales', kind: 'money', totalKey: 'sales' },
    { header: 'Cost', key: 'cost', kind: 'money', totalKey: 'cost' }, { header: 'Discount', key: 'discount', kind: 'money', totalKey: 'discount' }, { header: 'Profit', key: 'profit', kind: 'profit', totalKey: 'profit' }],
  totals: [{ key: 'sales', label: 'Net sales' }, { key: 'cost', label: 'Cost of goods' }, { key: 'profit', label: 'Profit' }],
}

export const REPORT_BY_ID = Object.fromEntries(REPORTS.map((r) => [r.id, r])) as Record<string, ReportDef>

// ---- export helpers
const q = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export function csvOf(def: ReportDef, rows: Row[], _totals: Row, f?: FilterState): string {
  const cols = colsOf(def, f ?? emptyFilters(def))
  return '﻿' + [cols.map((c) => q(c.header)).join(','), ...rows.map((r) => cols.map((c) => q(r[c.key])).join(','))].join('\r\n')
}
export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
